<div align="center">
  <img src="./public/logo.svg" width="76" height="76" alt="OpenSerial Studio Logo"/>
  <br/>
  <h1>OpenSerial Studio</h1>
  <p>Browser hardware workstation for Web Serial telemetry, Web Bluetooth RF testing, DSP metrology, virtual peripherals, binary framebuffers, multi-MCU flashing, and MCP.</p>

  <p>
    <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19.2-61DAFB.svg?logo=react" alt="React 19"></a>
    <a href="https://vitejs.dev/"><img src="https://img.shields.io/badge/Vite-8.1-646CFF.svg?logo=vite" alt="Vite 8"></a>
    <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/TailwindCSS-v4.3-38B2AC.svg?logo=tailwind-css" alt="Tailwind CSS v4"></a>
    <a href="https://openserial-studio.pages.dev/"><img src="https://img.shields.io/badge/Live_App-pages.dev-0ea5e9.svg?logo=cloudflarepages" alt="Live App on Cloudflare Pages"></a>
    <a href="https://modelcontextprotocol.io/"><img src="https://img.shields.io/badge/MCP-Compatible-green.svg?logo=mcp" alt="MCP Compatible"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps"><img src="https://img.shields.io/badge/PWA-Ready-5A0FC8.svg?logo=pwa" alt="PWA Ready"></a>
    <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  </p>

  <p><strong>Live App:</strong> <a href="https://openserial-studio.pages.dev/">https://openserial-studio.pages.dev/</a> (HTTPS, Web Serial and Web Bluetooth enabled)</p>
</div>

| Signal Dark | Signal Light |
| :---: | :---: |
| ![OpenSerial Studio Signal Dark theme running live telemetry, Hann-windowed FFT spectrum, and IEEE-1241 metrology](screenshot.png) | ![OpenSerial Studio Signal Light theme running live telemetry, Hann-windowed FFT spectrum, and IEEE-1241 metrology](screenshot-light.png) |

## Overview

[OpenSerial Studio](https://openserial-studio.pages.dev/) is a Chromium web console for debugging microcontrollers. From a single browser tab you can plot sensor waveforms, compute FFT distortion metrics, scan 2.4 GHz Wi-Fi and BLE links, test firmware against virtual peripherals over UART, inspect binary pixel streams, and flash ESP, MicroPython, and Arduino AVR boards directly over USB.

You can run it in two ways:

1. Direct browser mode uses Web Serial to open local COM or tty ports, flash supported boards, and benchmark BLE GATT peripherals over Web Bluetooth with nothing installed locally.
2. Bridge daemon mode runs a local Node service (`ws://127.0.0.1:8765`) that shares one physical serial port (or six built-in virtual MCU simulators) between the web UI and AI coding clients such as Claude, Cursor, or Antigravity over the Model Context Protocol (MCP).

```mermaid
flowchart TD
    subgraph Hardware ["Hardware / Virtual MCU"]
        MCU["Physical Microcontroller\n(ESP32 Family / ESP8266 / Arduino AVR / STM32 / RP2040)"]
        SIM["Virtual MCU Simulator\n(DSP / PID / IoT / Framebuffer / Wireless RF / Virtual Shield)"]
    end

    subgraph BridgeDaemon ["OpenSerial Bridge Daemon"]
        DEMUX["Binary & Text Stream Demuxer\n(8-Byte Pixel Stripper + UTF-8 Line Parser)"]
        MUX["Single-Owner Serial Multiplexer\n(Rate Limiter / Flash Release Lock / Linux Port Filter)"]
        MCP["MCP Server (JSON-RPC stdio)\n6 Hardware Tools · 13 Codegen Targets"]
        WSS["Unified HTTP + WebSocket Server\n(Static dist/ + /api/health + /ws Origin/Token Guard)"]
        RFBENCH["Opt-in LAN Wi-Fi iperf-mini (--rf-bench)\nTCP :8766 / UDP :8767 (OSB2, RFC 1918 LAN)"]
    end

    subgraph ClientLayer ["Clients & AI Tools"]
        WebUI["OpenSerial Studio Web App\n(PWA / React 19 / Canvas / Web Serial / Web Bluetooth / Auto-Sync)"]
        AI["AI Coding Agent\n(Claude / Cursor / Antigravity)"]
    end

    MCU <-->|"USB CDC, ESP/MicroPython/AVR Flasher & Auto-Sync"| WebUI
    MCU <-->|"BLE 5.0 NUS GATT"| WebUI
    MCU <-->|"2.4 GHz LAN Wi-Fi (OSB2)"| RFBENCH
    MCU -->|"Physical Serial"| DEMUX
    SIM -->|"In-Memory Stream"| DEMUX
    DEMUX --> MUX
    MUX <-->|"stdio JSON-RPC"| MCP <-->|"Tools"| AI
    MUX <-->|"Telemetry, Raw Hex & TX Echo"| WSS <-->|"WebSocket"| WebUI
```

## Six-tab workstation

Number keys `1` through `6` switch tabs, and `]` toggles the 320 px right-hand Inspector for controls pinned next to live plots. When a board runs an All-in-One Studio sketch or prebuilt binary, it announces its capabilities with an `os_studio` JSON frame (`proto`, `board`, `caps`, `mode`). The Tab Rail shows an Auto-Sync pill (`Auto -> All -> Off`), sends debounced `tab_mode` switches as you move between tabs, dims unsupported wireless tabs on boards without Wi-Fi or BLE, and includes a manual `Sync` button.

| Tab | What it does |
| :--- | :--- |
| `1 · Telemetry & DSP` | 1-, 2-, or 3-column waveform grid, numeric gauges, live Radix-2 FFT plots, and IEEE-1241 / IEEE-1057 metrology readouts. |
| `2 · Wireless & RF` | 2.4 GHz Wi-Fi spectrum and RSSI analyzer (Ch 1 to 13, `HT20`/`HT40+`/`HT40-` masks, `1/6/11` and `1/5/9/13` channel plans), BLE advertiser scanner, split coexistence view, formula-safe CSV export, and RF Bench (Web Bluetooth NUS GATT Echo RTT/TX/RX/jitter plus opt-in LAN Wi-Fi `iperf`-mini over `bridge/rfBenchServer.ts`). RF envelopes (`{"rf":...}`) stay separate from Tab 1 telemetry. |
| `3 · Virtual Shield` | Bidirectional hardware-in-the-loop breadboard over flat UART NDJSON (`{"vs":...}` RX, `{"vs_in":...}` TX) with an HD44780 `16x2`/`20x4` LCD, 4-digit 7-segment display, 8-channel LED bank, servo dial, muted-by-default WebAudio buzzer, `Q/W/E/R` push buttons, multi-waveform sensor injector, four presets, `*.shield.json` import/export, and `sim://virtual_shield`. |
| `4 · Framebuffer` | `requestAnimationFrame` pixel canvas outside the React render loop supporting `80x60`, `160x120`, and `320x240` presets (protocol addresses up to `512x512`), `1x`/`2x`/`4x`/`Fit` zoom, RGB and 64-Core Heatmap views, pixel inspection (`X, Y -> #RRGGBB · CoreID`), and PNG export. |
| `5 · Console & Sniffer` | 10,000-line virtualized ring buffer (`@tanstack/react-virtual`), plain and regex search, stream filters (`All`, `RX`, `TX`, `MCP`), ASCII and raw HEX views, timestamps, autoscroll lock, and `.log` export. |
| `6 · Control Panel` | Drag-and-drop control groups (`@dnd-kit/sortable`) for momentary Button, Slider, Toggle, and Numeric controls that can be pinned to any tab Inspector. |

The header combines a `USB`/`Bridge` source selector, a responsive `Ctrl+K` (`Cmd+K`) Command Palette trigger, a compact Connection Capsule, `REC`/`CSV` logging controls, `Flasher`, `</>` Code Generator, and a `Light / Dark / System` theme switcher (booted without FOUC via `public/theme-init.js`, with `@media (prefers-contrast: more)` support while keeping physical LCD, 7-segment, LED, and framebuffer canvases hardware-authentic). Press `?` at any time to open the Keyboard Shortcut Sheet, or use the Command Palette to jump between tabs, change baud rates, launch any of the four Flasher tabs directly, or copy secret-redacted diagnostics for bug reports. Non-blocking toast notifications confirm port connect/disconnect, recording, CSV export row counts, clipboard actions, and ESP/MicroPython/AVR flash outcomes, while a unified Escape overlay stack keeps active flashing locked against accidental dismissal.

The bottom Status Bar reports the detected USB bridge chip (Espressif Native USB, CH343/CH9102, CP210x, FTDI, ST-Link, RP2040, or Arduino), baud rate, protocol, `lines/s`, `kB/s`, dropped frames, the latest RX line, and a `?` shortcut button. Settings includes Appearance (`Light`/`Dark`/`System`), interface text scaling (`15px`, `17px`, `18px`), DTR/RTS control-line presets (`Auto`, `No Touch`, `ESP Auto-Reset`, `Native USB CDC`), a framing-noise baud suggestion banner, and a 3-second silent-port watchdog with a safe board reset recovery action. Switching ports clears stale state across all tabs automatically.

## Browser flashing and device deploy

Click `Flasher` in the header to open `Web Flasher & Device Deploy`. If the local Bridge holds the COM port, the modal releases the lock before requesting the USB port and hands the connection back when flashing finishes.

<p><img src="screenshot-web-flasher.png" width="100%" alt="OpenSerial Studio four-tab Web Flasher and Device Deploy modal showing MicroPython Raw REPL atomic staging and CRC-32 inspection"/></p>

| Flasher tab | Targets | Behavior |
| :--- | :--- | :--- |
| `Prebuilt ESP` | ESP32, ESP32-S3, ESP32-C3, ESP32-C6, ESP32-S2, ESP32-H2, ESP8266 (16 targets) | Auto-detects the ROM chip ID over `esptool-js`, verifies SHA-256 checksums, and flashes UART or Native USB CDC All-in-One Studio images (plus standalone S3 RF Lab and Virtual Shield builds). |
| `Local .bin (ESP)` | Any of the 7 ESP chip families | Flashes custom `.bin` files with auto-detect or chip guard, `0xE9` image header checks, `0x10000`/`0x1000`/`0x0` offset presets, and Windows CH343 `RTS -> DTR` reset timing. |
| `MicroPython (.py)` | RP2040 Pico, Pico W, ESP32 MicroPython, generic MicroPython | Enters Raw REPL (`Ctrl+C`, `Ctrl+A`), stages hex chunks into `_os_tmp.py` (256 KiB cap), checks size and IEEE CRC-32 on the MCU, atomically swaps to `main.py`/`boot.py`, exits (`Ctrl+B`), and soft-reboots (`Ctrl+D`). Includes All-in-One, Virtual Shield, Telemetry Starter, and custom `.py` upload. |
| `Arduino AVR (.hex)` | Uno (115200), Nano New (115200), Nano Old (57600), Pro Mini (57600), Mega 2560 (115200) | Parses IHEX32 with line-numbered checksum validation, blocks images that overlap the bootloader, pulses DTR/RTS reset, matches the 3-byte MCU signature, and flashes + verifies via STK500v1 or STK500v2 (with `0x80000000` extended flash addressing on ATmega2560). |

On Wi-Fi-capable ESP targets, the ESP tabs also include USB-only Runtime NVS Wi-Fi provisioning (`wifi_set` and `wifi_clear` in namespace `os_wifi`) so you can update credentials without recompiling. Bridge WebSocket blocks these commands, and Console and HEX logs redact passphrases (`"pass":"***"`).

## Telemetry parsing, hardware timebase, and DSP

The parser reads flat and nested JSON (`{"Temp": 25.4, "IMU": {"roll": 1.2}}`) with unit inference and `{value, unit}` unwrapping, key-value plotter strings (`Temp:25.4,Humid:60,Status:READY`), whitespace/CSV/TSV numeric columns, and raw `Uint8Array` binary HEX frames (`tx_raw_hex`) preserving bytes `>= 0x80` for binary protocols such as Modbus RTU.

Because USB CDC host polling introduces 1 ms to 16 ms timing jitter above 100 Hz, OpenSerial Studio extracts microcontroller timestamps (`t_us`, `time_us`, `t_ms`, `micros`, `millis`, `seq`, `n`), keeps timer fields off the widget grid, and tracks 32-bit `micros()` wrap-around at $2^{32} \approx 4294.9\text{ s}$. Binary framebuffer packets use an 8-byte header-framed format (`[0xAA, 0x55, X_low, Y_low, R, G, B, (nodeId & 0x3F) | (((X >> 8) & 1) << 6) | (((Y >> 8) & 1) << 7)]`) stripped by `StatefulBinaryDemuxer` before UTF-8 line splitting so `0x0A` pixel bytes never break text lines.

The DSP engine computes an in-place Radix-2 Cooley-Tukey FFT ($N \in \{64, 128, 256, 512, 1024\}$) with optional Auto FFT sizing (tracking measured $F_s$ with $\pm 15\%$ hysteresis and a 3 s debounce), Hann/Hamming/Rectangular windows, Gaussian log-parabolic and 3-point Lagrange sub-bin peak interpolation, IEEE-1241 SNR/THD/SINAD/ENOB (up to the 5th harmonic), IEEE-1057 3-parameter least-squares sine fit, and 50%-overlapping Hann Welch PSD.

## Firmware code generator

Click `</>` in the header to generate 13 firmware templates (`src/lib/codegen/`) matched to your workspace channels and pins, with direct handoff buttons into the matching ESP, MicroPython, or AVR deploy tab:

- Five All-in-One Studio templates with `os_studio` / `tab_mode` Auto-Sync: ESP32-Family (ESP32, S3, C3, C6, S2, H2), ESP8266 (NodeMCU / D1 Mini), Arduino AVR (zero-heap fixed buffer), STM32 HAL (DMA idle-line UART, zero `malloc`), and MicroPython (`select.poll()` with `network.WLAN` probe).
- Eight focused templates: Arduino/ESP32 JSON (`ArduinoJson` v7, static `rxBuffer[256]`), Arduino Zero-Lib Plotter, STM32 HAL + DMA Telemetry, MicroPython Telemetry, standalone ESP32-S3 Wireless & RF, and standalone Virtual Shield HAL shims for STM32 HAL C, Arduino/ESP32, and MicroPython.

## Verification tiers

Targets tested on physical silicon are listed separately from targets compiled with vendor toolchains or tested in simulators:

| Tier | Scope | What is checked |
| :--- | :--- | :--- |
| 1. Physical silicon | ESP32-S3 (Wi-Fi, BLE 5.0, Native USB/UART), ESP8266EX (NodeMCU v2 / CP210x) | Live USB Web Serial streaming, zero-RF cold boot, on-die `Temp_C`, 2.4 GHz Wi-Fi and BLE scans, split coex cooldown, BLE GATT RF Bench (S3), Virtual Shield HIL, `80x60` Framebuffer, and `esptool-js` flashing. |
| 2. Vendor toolchains (`arduino-cli`) | 16 prebuilt ESP targets across 7 chip families | Full `esp32:esp32` and `esp8266:esp8266` compilation to `.bin` images with SHA-256 manifest verification (`scripts/build-firmware.mjs`). |
| 3. Host FIL and virtual-port harnesses (`npm test`) | 11 MCU firmware targets (`g++/gcc -Wall -Wextra -Werror` + Python VM), MicroPython Raw REPL, AVR STK500v1/v2, Bridge/MCP, Signal UI theme/shortcuts | 277 unit and integration tests verifying generated firmware against stateful HAL/radio/DMA mocks, virtual Web Serial MicroPython atomic CRC-32 uploads, virtual STK500v1/v2 Intel HEX flashing, MCP tool contracts, WCAG AA theme contrast, zero hardcoded palette leaks, command palette ranking, overlay stack locking, and diagnostics secret redaction. |

Physical bench spot checks on RP2040 Pico, Arduino Uno/Nano, Mega 2560, STM32, and ESP32 variants beyond S3 and ESP8266 are welcome from contributors.

## Bridge daemon and MCP server

Pass `--static-dir ./dist` to run the built web app, `/api/health`, and WebSocket bridge (`/ws` and `/`) on one port (`127.0.0.1:8765`). The HTTP/WS layer pairs with reverse proxies such as `tailscale serve --bg 8765`, enforces `--allow-origin` CSWSH checks and constant-time Bearer or query tokens (`--token` / `OPENSERIAL_BRIDGE_TOKEN`), resolves Linux USB ports to `/dev/serial/by-id/*` while hiding empty legacy x86 `/dev/ttyS*` nodes (`--show-all-ports` overrides), and exposes six built-in simulators (`dsp_harmonics`, `pid_motor`, `iot_env`, `raymarcher_gpu`, `wireless_rf`, `virtual_shield`).

The stdio JSON-RPC 2.0 MCP server (`bridge/mcpServer.ts`) handles `ping`, `-32601`/`-32600` errors, silent notifications, and strict sequential FIFO stdin processing (256 KiB per-line limit) across six tools:

| MCP tool | Purpose |
| :--- | :--- |
| `serial_list_ports` | Lists physical serial ports and virtual simulation channels. |
| `serial_connect` | Connects to a hardware port or simulator and resets per-session domain state. |
| `serial_release_port` | Releases the COM lock (`released_for_flash`) for external flashers (`arduino-cli`, `esptool`, `stm32cubeprog`). |
| `serial_read_telemetry` | Returns `summary` or `complete` snapshots of channels, `studioDevice` (`os_studio`), `virtualShield` (`vs`), `rf` scans, and redacted `recentLogs`, with `coverage`, `residual_unknowns`, and `_meta.provenance.untrusted_content = true`. |
| `serial_send_command` | Sends ASCII text or raw HEX (`format: "hex"`), scrubs passphrases from echoed commands, sets `isError: true` on failure, and broadcasts `[MCP TX]` to dashboards. |
| `serial_generate_firmware` | Generates starter firmware for all 13 Code Generator platforms. |

## Quick start

Open [openserial-studio.pages.dev](https://openserial-studio.pages.dev/) in any Chromium browser (Chrome, Edge, Brave, Opera) to use Web Serial and Web Bluetooth without local installation. Node.js `v20+` (`v24+` recommended) is needed for the Bridge daemon, MCP server, virtual simulators, or local builds.

### Local development

```bash
git clone https://github.com/ptai-eng/OpenSerial-Studio.git
cd OpenSerial-Studio
npm install
npm run dev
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
npm run firmware:build -- --version 3.9.1

# Regenerate README Dark/Light Telemetry and Web Flasher screenshots (Playwright)
node scripts/capture-screenshots.mjs

# Deploy static frontend (including prebuilt firmware binaries) to Cloudflare Pages
npm run build && npx wrangler pages deploy dist --branch main
```

MCP client configuration (Claude Desktop or Cursor `claude_desktop_config.json`):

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

Open `</>` in the app, export the `.ino` inside a folder of the same name, and build with [`arduino-cli`](https://arduino.github.io/arduino-cli/) (`winget install ArduinoSA.CLI` on Windows, `brew install arduino-cli` on macOS/Linux):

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

> LAN Wi-Fi benchmark firewall (`--rf-bench`): the `iperf`-mini server stays disabled by default and rejects non-RFC 1918 clients. Allow inbound TCP `8766` and UDP `8767` on your private LAN firewall when binding `--rf-bench-host 0.0.0.0` (`node.exe` in Windows Defender Firewall, or subnet rules in `ufw` on Linux).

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

MIT License.
