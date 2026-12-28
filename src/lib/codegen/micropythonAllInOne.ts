/**
 * Unified All-in-One MicroPython Firmware (RP2040 Pico / Pico W / ESP32).
 * Auto-detects network.WLAN at boot to advertise optional "rf_wifi" capability cleanly.
 */
export function generateMicroPythonAllInOneCode(): string {
  return `"""
OpenSerial Studio — Unified All-in-One MicroPython Firmware
Target: Raspberry Pi Pico / Pico W (RP2040/RP2350) & ESP32 MicroPython
Protocol: JSON + 8-byte binary Framebuffer over USB CDC (115200 bps)
"""

import json
import math
import select
import sys
import time

try:
    import network
    _WLAN = network.WLAN(network.STA_IF)
    HAS_WIFI = _WLAN is not None
except Exception:
    _WLAN = None
    HAS_WIFI = False
_WIFI_READY = False

def ensure_wifi_ready():
    global _WIFI_READY
    if _WIFI_READY or not HAS_WIFI or _WLAN is None:
        return
    _WLAN.active(True)
    _WIFI_READY = True

CAPS = ["telemetry", "shield", "framebuffer"]
if HAS_WIFI:
    CAPS.insert(1, "rf_wifi")

BOARD_NAME = "MicroPython + Wi-Fi" if HAS_WIFI else "MicroPython MCU"
current_mode = "telemetry"
tele_freq_hz = 5.0
tele_amp_v = 1.35
rf_auto = True
rf_interval_ms = 2000
rf_mode = "wifi" if HAS_WIFI else "ble"
vs_state = {"temp": 24.8, "hum": 52.0, "lux": 320.0, "dist": 42.0, "p0": 50.0, "p1": 65.0, "servo": 90, "led_mask": 3, "page": 0, "btn": [0] * 8}
vs_dirty = True
fb_idx = 0
fb_tick = 0
AUTH_MAP = {0: "OPEN", 1: "WEP", 2: "WPA", 3: "WPA2", 4: "WPA/WPA2", 5: "WPA2_EAP"}

def emit_announcement():
    env = {"os_studio": {"proto": 1, "board": BOARD_NAME, "caps": CAPS, "mode": current_mode}}
    sys.stdout.write(json.dumps(env) + "\\n")

def emit_rf_status():
    sys.stdout.write(json.dumps({
        "rf": "rf_status",
        "mode": rf_mode,
        "scanning": False,
        "auto": rf_auto,
        "interval_ms": rf_interval_ms,
        "dropped": 0,
        "wifi_saved": False,
        "ssid": "",
        "t_ms": time.ticks_ms(),
    }) + "\\n")

def send_pixel_512(x, y, r, g, b, core_id=0):
    packed = (int(core_id) & 0x3F) | (((int(x) >> 8) & 0x01) << 6) | (((int(y) >> 8) & 0x01) << 7)
    sys.stdout.buffer.write(bytes([0xAA, 0x55, int(x) & 0xFF, int(y) & 0xFF, int(r) & 0xFF, int(g) & 0xFF, int(b) & 0xFF, packed]))

def emit_telemetry():
    now_us = time.ticks_us()
    t_sec = now_us * 1.0e-6
    sig = 1.65 + tele_amp_v * math.sin(6.283185 * tele_freq_hz * t_sec)
    sys.stdout.write(json.dumps({"t_us": now_us, "Signal_V": round(sig, 4)}) + "\\n")

def emit_shield():
    global vs_dirty
    t_str = "%.1f" % vs_state["temp"]
    if vs_state["page"]:
        r0 = ("H:%d%% D:%dcm" % (int(vs_state["hum"]), int(vs_state["dist"]))).ljust(16)[:16]
    else:
        r0 = ("T:%sC H:%d%%" % (t_str, int(vs_state["hum"]))).ljust(16)[:16]
    r1 = ("P0:%d%% SRV:%03d" % (int(vs_state["p0"]), int(vs_state["servo"]))).ljust(16)[:16]
    pkt = {
        "vs": {
            "lcd": [r0, r1],
            "backlight": 1,
            "seg7": t_str,
            "led_mask": vs_state["led_mask"],
            "rgb": [20, 200, 220],
            "servo": vs_state["servo"],
            "buzzer": {"on": 0, "freq": 0},
        }
    }
    sys.stdout.write(json.dumps(pkt) + "\\n")
    vs_dirty = False

def scan_wifi_once():
    if not HAS_WIFI or _WLAN is None:
        return
    ensure_wifi_ready()
    seq = int(time.ticks_ms() // 1000)
    sys.stdout.write(json.dumps({"rf": "wifi_scan_start", "scan": seq, "t_ms": time.ticks_ms()}) + "\\n")
    try:
        nets = _WLAN.scan()
    except Exception:
        nets = []
    for item in nets:
        ssid = item[0].decode("utf-8", "replace") if isinstance(item[0], bytes) else str(item[0])
        bssid = ":".join("%02X" % b for b in item[1])
        auth_code = int(item[4]) if len(item) > 4 else 3
        auth_label = AUTH_MAP.get(auth_code, "WPA2")
        sys.stdout.write(json.dumps({
            "rf": "wifi_ap", "scan": seq, "ssid": ssid, "bssid": bssid,
            "ch": int(item[2]), "sec": "none", "rssi": int(item[3]), "auth": auth_label, "t_ms": time.ticks_ms()
        }) + "\\n")
    sys.stdout.write(json.dumps({"rf": "wifi_scan_end", "scan": seq, "count": len(nets), "t_ms": time.ticks_ms()}) + "\\n")

poll_obj = select.poll()
poll_obj.register(sys.stdin, select.POLLIN)
emit_announcement()
last_announce = time.ticks_ms()
last_tele = last_announce
last_shield = last_announce
last_fb = last_announce
last_rf = 0

while True:
    if poll_obj.poll(0):
        line = sys.stdin.readline()
        if line:
            try:
                cmd = json.loads(line.strip())
                cname = cmd.get("cmd")
                if cname == "studio_hello":
                    emit_announcement()
                elif cname == "tab_mode":
                    tab = cmd.get("tab", "telemetry")
                    if tab in ("telemetry", "wireless", "shield", "framebuffer", "all"):
                        current_mode = tab
                    if current_mode in ("shield", "all"):
                        vs_dirty = True
                    if current_mode in ("wireless", "all") and HAS_WIFI:
                        emit_rf_status()
                        scan_wifi_once()
                        last_rf = time.ticks_ms()
                    emit_announcement()
                elif cname == "rf_scan_wifi":
                    scan_wifi_once()
                elif cname == "rf_auto":
                    rf_auto = bool(cmd.get("enabled", True))
                    if "interval_ms" in cmd:
                        try:
                            rf_interval_ms = max(1000, min(60000, int(cmd["interval_ms"])))
                        except Exception:
                            pass
                    emit_rf_status()
                elif cname == "rf_mode":
                    rf_mode = "wifi" if HAS_WIFI else "ble"
                    emit_rf_status()
                elif "vs_in" in cmd:
                    vin = cmd["vs_in"]
                    if "btn" in vin:
                        b_idx = int(vin["btn"])
                        if 0 <= b_idx < 8:
                            prev = vs_state["btn"][b_idx]
                            pol_low = str(vin.get("pol", "high")) == "low"
                            st_val = int(vin.get("state", 0 if pol_low else 1))
                            pressed = 1 if ((st_val == 0) if pol_low else (st_val == 1)) else 0
                            vs_state["btn"][b_idx] = pressed
                            if not prev and pressed:
                                if b_idx == 0:
                                    vs_state["page"] = 1 - vs_state["page"]
                                vs_state["led_mask"] ^= (1 << (b_idx & 0x07))
                    mode = str(vin.get("mode", "phys"))
                    raw_adc = mode in ("adc12", "adc10")
                    max_c = 4095.0 if mode == "adc12" else 1023.0
                    vref = 3.3 if mode == "adc12" else 5.0
                    if "temp" in vin:
                        fv = float(vin["temp"])
                        vs_state["temp"] = max(-10.0, min(150.0, ((fv / max_c) * vref) / 0.01 if raw_adc else fv))
                    if "hum" in vin:
                        vs_state["hum"] = max(0.0, min(100.0, float(vin["hum"])))
                    if "lux" in vin:
                        fv = float(vin["lux"])
                        vs_state["lux"] = max(0.0, min(1000.0, (fv / max_c) * 1000.0 if raw_adc else fv))
                    if "dist" in vin:
                        vs_state["dist"] = max(2.0, min(400.0, float(vin["dist"])))
                    if "p0" in vin:
                        fv = float(vin["p0"])
                        vs_state["p0"] = max(0.0, min(100.0, (fv / max_c) * 100.0 if raw_adc else fv))
                        vs_state["servo"] = int((vs_state["p0"] * 180.0) / 100.0)
                    if "p1" in vin:
                        fv = float(vin["p1"])
                        vs_state["p1"] = max(0.0, min(100.0, (fv / max_c) * 100.0 if raw_adc else fv))
                    vs_dirty = True
                else:
                    if "freq_hz" in cmd:
                        tele_freq_hz = max(0.5, min(40.0, float(cmd["freq_hz"])))
                    if "amp" in cmd:
                        tele_amp_v = max(0.1, min(3.0, float(cmd["amp"])))
            except Exception:
                pass

    now = time.ticks_ms()
    if current_mode != "framebuffer" and time.ticks_diff(now, last_announce) >= 3000:
        last_announce = now
        emit_announcement()
    if current_mode in ("telemetry", "all") and time.ticks_diff(now, last_tele) >= (100 if current_mode == "all" else 20):
        last_tele = now
        emit_telemetry()
    if current_mode in ("shield", "all") and (vs_dirty or time.ticks_diff(now, last_shield) >= (250 if current_mode == "all" else 100)):
        last_shield = now
        emit_shield()
    if current_mode in ("wireless", "all") and HAS_WIFI and rf_auto and rf_mode != "ble" and time.ticks_diff(now, last_rf) >= rf_interval_ms:
        scan_wifi_once()
        last_rf = time.ticks_ms()
    if current_mode == "framebuffer" and time.ticks_diff(now, last_fb) >= 20:
        last_fb = now
        for _ in range(12):
            idx = fb_idx
            fb_idx += 1
            if fb_idx >= 4800:
                fb_idx = 0
                fb_tick += 1
            x = idx % 80
            y = idx // 80
            v = (x * 3 + y * 4 + fb_tick * 5) & 0xFF
            send_pixel_512(x, y, v, 255 - v, (y * 4) & 0xFF, 0)
    time.sleep_ms(1 if current_mode in ("framebuffer", "telemetry") else 10)
`;
}
