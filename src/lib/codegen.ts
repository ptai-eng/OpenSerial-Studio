export interface ControlSpec {
  id: string;
  type: 'button' | 'slider' | 'toggle' | 'numeric';
}

export type CodegenPlatform = 'arduino' | 'plotter' | 'stm32' | 'micropython' | 'esp32_rf';

// Valid Arduino Uno/Nano PWM-capable timer pins: D3, D5, D6, D9, D10, D11
export const ARDUINO_PWM_PINS = [3, 5, 6, 9, 10, 11] as const;
// Valid Arduino Uno/Nano standard digital output pins (excluding Serial D0/D1)
export const ARDUINO_DIGITAL_PINS = [2, 4, 7, 8, 12, 13] as const;

// Safe ADC1 pins on ESP32 (GPIO 32..39) — safe to use with active Wi-Fi (avoids ADC2 conflict)
export const ESP32_ADC1_PINS = [32, 33, 34, 35, 36, 39] as const;
// Analog ADC pins on Raspberry Pi Pico RP2040/RP2350
export const PICO_ADC_PINS = [26, 27, 28] as const;

function sanitizeIdentifier(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^[0-9]/, '_$&');
  return cleaned || 'channel';
}

function stripControlChars(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) out += raw[i];
  }
  return out;
}

function escapeCString(raw: string): string {
  return stripControlChars(
    raw
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
      .replace(/\t/g, '\\t'),
  );
}

function escapeCJsonFormatKey(raw: string): string {
  return stripControlChars(
    raw
      .replace(/\\/g, '\\\\\\\\')
      .replace(/"/g, '\\\\\\"')
      .replace(/%/g, '%%'),
  );
}

function escapeLineComment(raw: string): string {
  return stripControlChars(
    raw
      .replace(/[\r\n]+/g, ' ')
      .replace(/\*\//g, '* /'),
  ).trim();
}

function escapePythonString(raw: string): string {
  return stripControlChars(
    raw
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
      .replace(/\t/g, '\\t'),
  );
}

/**
 * Platform 1: Arduino / ESP32 (C++ with ArduinoJson v7 & static char buffer)
 */
export function generateArduinoCode(widgets: string[], controls: ControlSpec[]): string {
  const hasRx = controls.length > 0;
  const hasTx = widgets.length > 0;
  const txWidgets = hasTx ? widgets : ['Temperature', 'Humidity'];

  let code = `/*
 * OpenSerial Studio v3.5 — Auto-Generated Firmware
 * Target: Arduino (Uno, Mega, Nano) / ESP32 / WCH CH32V208 (RISC-V)
 * Protocol: JSON + 8-Byte Bit-Packed Framebuffer over UART (115200 bps)
 * Dependency: ArduinoJson v7+ (install via Library Manager)
 * Memory Safety: Uses static char rxBuffer (zero String heap fragmentation)
 */

#include <Arduino.h>
#include <ArduinoJson.h>

unsigned long lastSendTime = 0;
const unsigned long SEND_INTERVAL_MS = 100; // 10 Hz telemetry rate

/**
 * 64-Core GPU Framebuffer Helper (v3.2 Bit-Packed 9-Bit Coordinates 0..511)
 * Emits 8-byte binary pixel packet: [0xAA, 0x55, X_low, Y_low, R, G, B, CORE_AND_XY_HIGH]
 */
static inline void sendPixel512(uint16_t x, uint16_t y, uint8_t r, uint8_t g, uint8_t b, uint8_t coreId) {
  uint8_t pkt[8] = {
    0xAA,
    0x55,
    (uint8_t)(x & 0xFF),
    (uint8_t)(y & 0xFF),
    r,
    g,
    b,
    (uint8_t)((coreId & 0x3F) | (((x >> 8) & 0x01) << 6) | (((y >> 8) & 0x01) << 7))
  };
  Serial.write(pkt, 8);
}

`;

  if (hasRx) {
    code += `// Static RX Ring/Line Buffer (avoids Arduino String heap fragmentation)\n`;
    code += `static char rxBuffer[256];\n`;
    code += `static size_t rxIndex = 0;\n\n`;
  }

  code += `// --- Hardware Pin Mapping ---\n`;
  if (hasRx) {
    let pwmIdx = 0;
    let digIdx = 0;
    controls.forEach((c) => {
      const ident = sanitizeIdentifier(c.id);
      const commentId = escapeLineComment(c.id);
      if (c.type === 'slider') {
        const pin = ARDUINO_PWM_PINS[pwmIdx % ARDUINO_PWM_PINS.length];
        pwmIdx++;
        code += `const int ${ident}_PIN = ${pin}; // PWM OUT (Timer pin D${pin}) for "${commentId}"\n`;
      } else {
        const pin = ARDUINO_DIGITAL_PINS[digIdx % ARDUINO_DIGITAL_PINS.length];
        digIdx++;
        code += `const int ${ident}_PIN = ${pin}; // Digital OUT (D${pin}) for "${commentId}"\n`;
      }
    });
  }

  if (hasTx || !hasRx) {
    txWidgets.forEach((w, i) => {
      const ident = sanitizeIdentifier(w);
      code += `const int ${ident}_PIN = A${i}; // Analog IN for "${escapeLineComment(w)}"\n`;
    });
  }

  code += `\nvoid setup() {\n  Serial.begin(115200);\n  while (!Serial) { ; }\n`;

  if (hasRx) {
    code += `\n  // Configure actuator output pins\n`;
    controls.forEach((c) => {
      const ident = sanitizeIdentifier(c.id);
      code += `  pinMode(${ident}_PIN, OUTPUT);\n`;
    });
  }

  code += `}\n\n`;

  if (hasRx) {
    code += `void processCommandLine(const char* jsonLine) {\n`;
    code += `  JsonDocument doc;\n`;
    code += `  DeserializationError error = deserializeJson(doc, jsonLine);\n`;
    code += `  if (error) return;\n\n`;
    controls.forEach((c) => {
      const ident = sanitizeIdentifier(c.id);
      const keyLit = escapeCString(c.id);
      if (c.type === 'button') {
        code += `  if (doc["${keyLit}"].is<int>()) {\n`;
        code += `    int state = doc["${keyLit}"].as<int>();\n`;
        code += `    digitalWrite(${ident}_PIN, state ? HIGH : LOW);\n`;
        code += `  }\n`;
      } else {
        code += `  if (doc["${keyLit}"].is<float>() || doc["${keyLit}"].is<int>()) {\n`;
        code += `    int pwmVal = constrain((int)doc["${keyLit}"].as<float>(), 0, 255);\n`;
        code += `    analogWrite(${ident}_PIN, pwmVal);\n`;
        code += `  }\n`;
      }
    });
    code += `}\n\n`;
  }

  code += `void loop() {\n`;

  if (hasRx) {
    code += `  // --- RX: Non-blocking Serial Line Reader ---\n`;
    code += `  while (Serial.available() > 0) {\n`;
    code += `    char ch = (char)Serial.read();\n`;
    code += `    if (ch == '\\n' || ch == '\\r') {\n`;
    code += `      if (rxIndex > 0) {\n`;
    code += `        rxBuffer[rxIndex] = '\\0';\n`;
    code += `        processCommandLine(rxBuffer);\n`;
    code += `        rxIndex = 0;\n`;
    code += `      }\n`;
    code += `    } else if (rxIndex < sizeof(rxBuffer) - 1) {\n`;
    code += `      rxBuffer[rxIndex++] = ch;\n`;
    code += `    } else {\n`;
    code += `      rxIndex = 0; // Overflow protection\n`;
    code += `    }\n`;
    code += `  }\n\n`;
  }

  if (hasTx || !hasRx) {
    code += `  // --- TX: Non-blocking Sensor Telemetry ---\n`;
    code += `  unsigned long now = millis();\n`;
    code += `  if (now - lastSendTime >= SEND_INTERVAL_MS) {\n`;
    code += `    lastSendTime = now;\n\n`;
    code += `    JsonDocument doc;\n`;
    code += `    doc["t_us"] = micros(); // Microsecond hardware timebase (zero USB CDC jitter)\n`;
    txWidgets.forEach((w) => {
      const ident = sanitizeIdentifier(w);
      code += `    doc["${escapeCString(w)}"] = analogRead(${ident}_PIN);\n`;
    });
    code += `\n    serializeJson(doc, Serial);\n`;
    code += `    Serial.println();\n`;
    code += `  }\n`;
  }

  code += `}\n`;
  return code;
}

/**
 * Platform 2: Zero-Library Arduino / AVR (Lightweight Key:Value Serial Plotter format)
 */
export function generateArduinoPlotterCode(widgets: string[], controls: ControlSpec[]): string {
  const hasRx = controls.length > 0;
  const hasTx = widgets.length > 0;
  const txWidgets = hasTx ? widgets : ['Temp', 'Humid'];

  let code = `/*
 * OpenSerial Studio v3.5 — Zero-Library Lightweight Firmware
 * Target: Any 8-bit/32-bit MCU (ATmega328P, ATtiny, STM32duino, ESP32)
 * Protocol: Key:Value Serial Plotter Stream (Zero external libraries required!)
 */

#include <Arduino.h>
#include <stdlib.h>
#include <string.h>

unsigned long lastSendTime = 0;
const unsigned long SEND_INTERVAL_MS = 50; // 20 Hz fast plotter stream

`;

  if (hasRx) {
    code += `static char rxBuffer[128];\n`;
    code += `static uint8_t rxIndex = 0;\n\n`;
    let pwmIdx = 0;
    let digIdx = 0;
    controls.forEach((c) => {
      const ident = sanitizeIdentifier(c.id);
      const commentId = escapeLineComment(c.id);
      if (c.type === 'slider') {
        const pin = ARDUINO_PWM_PINS[pwmIdx % ARDUINO_PWM_PINS.length];
        pwmIdx++;
        code += `const int ${ident}_PIN = ${pin}; // PWM pin D${pin} for "${commentId}"\n`;
      } else {
        const pin = ARDUINO_DIGITAL_PINS[digIdx % ARDUINO_DIGITAL_PINS.length];
        digIdx++;
        code += `const int ${ident}_PIN = ${pin}; // Digital pin D${pin} for "${commentId}"\n`;
      }
    });
  }

  txWidgets.forEach((w, i) => {
    const ident = sanitizeIdentifier(w);
    code += `const int ${ident}_PIN = A${i};\n`;
  });

  code += `\nvoid setup() {\n  Serial.begin(115200);\n`;
  if (hasRx) {
    controls.forEach((c) => {
      const ident = sanitizeIdentifier(c.id);
      code += `  pinMode(${ident}_PIN, OUTPUT);\n`;
    });
  }
  code += `}\n\n`;

  if (hasRx) {
    code += `// Parses either {"KEY":123} or KEY:123 without external libraries\n`;
    code += `void parseLightweightCommand(const char* line) {\n`;
    controls.forEach((c) => {
      const ident = sanitizeIdentifier(c.id);
      code += `  const char* pos_${ident} = strstr(line, "${escapeCString(c.id)}");\n`;
      code += `  if (pos_${ident}) {\n`;
      code += `    const char* colon = strchr(pos_${ident}, ':');\n`;
      code += `    if (colon) {\n`;
      code += `      int val = atoi(colon + 1);\n`;
      if (c.type === 'button') {
        code += `      digitalWrite(${ident}_PIN, val ? HIGH : LOW);\n`;
      } else {
        code += `      analogWrite(${ident}_PIN, constrain(val, 0, 255));\n`;
      }
      code += `    }\n`;
      code += `  }\n`;
    });
    code += `}\n\n`;
  }

  code += `void loop() {\n`;
  if (hasRx) {
    code += `  while (Serial.available() > 0) {\n`;
    code += `    char ch = (char)Serial.read();\n`;
    code += `    if (ch == '\\n' || ch == '\\r') {\n`;
    code += `      if (rxIndex > 0) {\n`;
    code += `        rxBuffer[rxIndex] = '\\0';\n`;
    code += `        parseLightweightCommand(rxBuffer);\n`;
    code += `        rxIndex = 0;\n`;
    code += `      }\n`;
    code += `    } else if (rxIndex < sizeof(rxBuffer) - 1) {\n`;
    code += `      rxBuffer[rxIndex++] = ch;\n`;
    code += `    }\n`;
    code += `  }\n\n`;
  }

  code += `  if (millis() - lastSendTime >= SEND_INTERVAL_MS) {\n`;
  code += `    lastSendTime = millis();\n`;
  code += `    Serial.print("t_us:");\n`;
  code += `    Serial.print(micros());\n`;
  code += `    Serial.print(",");\n`;
  txWidgets.forEach((w, idx) => {
    const ident = sanitizeIdentifier(w);
    code += `    Serial.print("${escapeCString(w)}:");\n`;
    code += `    Serial.print(analogRead(${ident}_PIN));\n`;
    if (idx < txWidgets.length - 1) {
      code += `    Serial.print(",");\n`;
    }
  });
  code += `    Serial.println();\n`;
  code += `  }\n`;
  code += `}\n`;

  return code;
}

/**
 * Platform 3: STM32 (HAL C with UART Idle DMA & snprintf)
 */
export function generateSTM32Code(widgets: string[], controls: ControlSpec[]): string {
  const hasRx = controls.length > 0;
  const hasTx = widgets.length > 0;
  const txWidgets = hasTx ? widgets : ['Temperature', 'Voltage_V'];

  let code = `/*
 * OpenSerial Studio v3.5 — STM32 HAL Firmware Template
 * Target: STM32F1 / STM32F4 / STM32G4 / STM32H7 (STM32CubeIDE)
 * UART Peripheral: huart2 (115200-8-N-1, DMA / Interrupt RX enabled)
 *
 * NOTE FOR FLOAT PRINTING (%.2f):
 * In STM32CubeIDE / GCC ARM toolchain, float support in snprintf is disabled by default to save flash.
 * Enable it via: Project Properties -> C/C++ Build -> Settings -> Tool Settings -> MCU GCC Linker -> Miscellaneous -> Linker flags: add "-u _printf_float"
 */

#include "main.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern UART_HandleTypeDef huart2;

#define UART_RX_BUF_SIZE 256
#define UART_TX_BUF_SIZE 256

/**
 * 64-Core GPU Framebuffer Helper (v3.2 Bit-Packed 9-Bit Coordinates 0..511)
 * Emits 8-byte binary pixel packet: [0xAA, 0x55, X_low, Y_low, R, G, B, CORE_AND_XY_HIGH]
 */
static inline void OpenSerial_SendPixel512(uint16_t x, uint16_t y, uint8_t r, uint8_t g, uint8_t b, uint8_t coreId) {
    uint8_t pkt[8] = {
        0xAA,
        0x55,
        (uint8_t)(x & 0xFF),
        (uint8_t)(y & 0xFF),
        r,
        g,
        b,
        (uint8_t)((coreId & 0x3F) | (((x >> 8) & 0x01) << 6) | (((y >> 8) & 0x01) << 7))
    };
    HAL_UART_Transmit(&huart2, pkt, 8, 10);
}

static uint8_t rxDmaBuffer[UART_RX_BUF_SIZE];
static volatile char rxCommandLine[UART_RX_BUF_SIZE];
static volatile uint8_t rxFrameReady = 0;
static uint32_t lastTelemetryTick = 0;

/**
 * Call OpenSerial_Init() once inside main() after MX_USART2_UART_Init()
 */
void OpenSerial_Init(void) {
    HAL_UARTEx_ReceiveToIdle_DMA(&huart2, rxDmaBuffer, UART_RX_BUF_SIZE);
    // Ignore half-transfer DMA interrupts so callback only triggers on idle line or complete frame
    __HAL_DMA_DISABLE_IT(huart2.hdmarx, DMA_IT_HT);
}

/**
 * STM32 HAL UART Idle Line Callback — captures complete JSON/Command frames via DMA
 */
void HAL_UARTEx_RxEventCallback(UART_HandleTypeDef *huart, uint16_t Size) {
    if (huart->Instance == USART2) {
        // Prevent race condition: only write if previous frame was consumed by main task
        if (!rxFrameReady) {
            uint16_t copyLen = (Size < UART_RX_BUF_SIZE - 1) ? Size : (UART_RX_BUF_SIZE - 1);
            memcpy((void *)rxCommandLine, rxDmaBuffer, copyLen);
            rxCommandLine[copyLen] = '\\0';
            rxFrameReady = 1;
        }
        // Re-arm DMA receive to idle line and keep HT interrupt disabled
        HAL_UARTEx_ReceiveToIdle_DMA(&huart2, rxDmaBuffer, UART_RX_BUF_SIZE);
        __HAL_DMA_DISABLE_IT(huart2.hdmarx, DMA_IT_HT);
    }
}

`;

  if (hasRx) {
    code += `static void OpenSerial_ProcessRx(const char *line) {\n`;
    controls.forEach((c) => {
      const ident = sanitizeIdentifier(c.id);
      const keyLit = escapeCString(c.id);
      const commentId = escapeLineComment(c.id);
      code += `    const char *p_${ident} = strstr(line, "\\"${keyLit}\\"");\n`;
      code += `    if (p_${ident}) {\n`;
      code += `        const char *colon = strchr(p_${ident}, ':');\n`;
      code += `        if (colon) {\n`;
      code += `            int val = atoi(colon + 1);\n`;
      if (c.type === 'button') {
        code += `            // Example GPIO Output for ${commentId}:\n`;
        code += `            HAL_GPIO_WritePin(GPIOA, GPIO_PIN_5, val ? GPIO_PIN_SET : GPIO_PIN_RESET);\n`;
      } else {
        code += `            // Example Timer PWM Duty update for ${commentId}:\n`;
        code += `            // __HAL_TIM_SET_COMPARE(&htim1, TIM_CHANNEL_1, (uint32_t)val);\n`;
        code += `            (void)val;\n`;
      }
      code += `        }\n`;
      code += `    }\n`;
    });
    code += `}\n\n`;
  }

  code += `/**
 * Call OpenSerial_Task() inside your main while(1) loop or FreeRTOS task
 */
void OpenSerial_Task(void) {
`;

  if (hasRx) {
    code += `    // --- 1. Handle Incoming Commands from Web Dashboard (Thread-safe snapshot) ---\n`;
    code += `    if (rxFrameReady) {\n`;
    code += `        char localBuf[UART_RX_BUF_SIZE];\n`;
    code += `        __disable_irq();\n`;
    code += `        memcpy(localBuf, (const void *)rxCommandLine, sizeof(localBuf));\n`;
    code += `        rxFrameReady = 0;\n`;
    code += `        __enable_irq();\n`;
    code += `        OpenSerial_ProcessRx(localBuf);\n`;
    code += `    }\n\n`;
  }

  code += `    // --- 2. Non-blocking Telemetry Transmission (10 Hz) ---\n`;
  code += `    uint32_t now = HAL_GetTick();\n`;
  code += `    if (now - lastTelemetryTick >= 100) {\n`;
  code += `        lastTelemetryTick = now;\n`;
  code += `        char txBuf[UART_TX_BUF_SIZE];\n`;

  const formatParts = txWidgets.map((w) => `\\"${escapeCJsonFormatKey(w)}\\":%.2f`).join(',');
  const argParts = txWidgets.map((_, idx) => `${(24.5 + idx * 3.2).toFixed(2)}f`).join(', ');

  code += `        int len = snprintf(txBuf, sizeof(txBuf), "{\\"t_us\\":%lu,${formatParts}}\\r\\n", (unsigned long)(HAL_GetTick() * 1000), ${argParts});\n`;
  code += `        if (len > 0) {\n`;
  code += `            size_t txLen = ((size_t)len >= sizeof(txBuf)) ? (sizeof(txBuf) - 1) : (size_t)len;\n`;
  code += `            HAL_UART_Transmit(&huart2, (uint8_t *)txBuf, (uint16_t)txLen, 20);\n`;
  code += `        }\n`;
  code += `    }\n`;
  code += `}\n`;

  return code;
}

/**
 * Platform 4: MicroPython (ESP32 / Raspberry Pi Pico RP2040 / RP2350)
 */
export function generateMicroPythonCode(widgets: string[], controls: ControlSpec[]): string {
  const hasRx = controls.length > 0;
  const hasTx = widgets.length > 0;
  const txWidgets = hasTx ? widgets : ['Temperature', 'Humidity'];

  let code = `"""
OpenSerial Studio v3.5 — Auto-Generated MicroPython Firmware
Target: ESP32 / Raspberry Pi Pico (RP2040 / RP2350)
Protocol: JSON over USB CDC / UART (115200 bps)
"""

import machine
import json
import time
import select
import sys

# --- Hardware Pin Configuration ---
# Notes:
# - ESP32: Uses ADC1 pins (GPIO 32..39) so ADC reads remain functional while Wi-Fi is active.
# - RP2040 Pico: Uses analog GP26 (ADC0), GP27 (ADC1), GP28 (ADC2).
`;

  if (hasRx) {
    controls.forEach((c, i) => {
      const ident = sanitizeIdentifier(c.id);
      if (c.type === 'button') {
        code += `${ident}_pin = machine.Pin(${i + 2}, machine.Pin.OUT)\n`;
      } else {
        code += `${ident}_pwm = machine.PWM(machine.Pin(${i + 2}))\n`;
        code += `${ident}_pwm.freq(1000)\n`;
      }
    });
  }

  if (hasTx || !hasRx) {
    txWidgets.forEach((w, i) => {
      const ident = sanitizeIdentifier(w);
      const espPin = ESP32_ADC1_PINS[i % ESP32_ADC1_PINS.length];
      const picoPin = PICO_ADC_PINS[i % PICO_ADC_PINS.length];
      code += `${ident}_adc = machine.ADC(machine.Pin(${espPin})) # ESP32 ADC1 GPIO${espPin} (or machine.Pin(${picoPin}) on RP2040 Pico)\n`;
    });
  }

  code += `
def set_pwm_level(pwm_obj, val_0_to_255):
    clamped = max(0, min(255, int(val_0_to_255)))
    if hasattr(pwm_obj, "duty_u16"):
        pwm_obj.duty_u16(int(clamped * 65535 / 255))
    else:
        pwm_obj.duty(int(clamped * 1023 / 255))

def send_pixel_512(x, y, r, g, b, core_id=0):
    """Emits 8-byte bit-packed binary pixel frame ([0xAA, 0x55, X_low, Y_low, R, G, B, CORE_XY_HIGH])"""
    packed = (int(core_id) & 0x3F) | (((int(x) >> 8) & 0x01) << 6) | (((int(y) >> 8) & 0x01) << 7)
    pkt = bytes([0xAA, 0x55, int(x) & 0xFF, int(y) & 0xFF, int(r) & 0xFF, int(g) & 0xFF, int(b) & 0xFF, packed])
    sys.stdout.buffer.write(pkt)

last_send_ms = time.ticks_ms()
SEND_INTERVAL_MS = 100

poll_obj = select.poll()
poll_obj.register(sys.stdin, select.POLLIN)

while True:
`;

  if (hasRx) {
    code += `    # --- RX: Non-blocking Command Reader ---\n`;
    code += `    if poll_obj.poll(0):\n`;
    code += `        line = sys.stdin.readline()\n`;
    code += `        if line:\n`;
    code += `            try:\n`;
    code += `                cmd = json.loads(line.strip())\n`;
    controls.forEach((c) => {
      const ident = sanitizeIdentifier(c.id);
      const pyKey = escapePythonString(c.id);
      code += `                if "${pyKey}" in cmd:\n`;
      if (c.type === 'button') {
        code += `                    ${ident}_pin.value(1 if int(cmd["${pyKey}"]) else 0)\n`;
      } else {
        code += `                    set_pwm_level(${ident}_pwm, cmd["${pyKey}"])\n`;
      }
    });
    code += `            except Exception:\n`;
    code += `                pass\n\n`;
  }

  if (hasTx || !hasRx) {
    code += `    # --- TX: Periodic Sensor Telemetry ---\n`;
    code += `    now_ms = time.ticks_ms()\n`;
    code += `    if time.ticks_diff(now_ms, last_send_ms) >= SEND_INTERVAL_MS:\n`;
    code += `        last_send_ms = now_ms\n`;
    code += `        payload = {\n`;
    code += `            "t_us": time.ticks_us(),\n`;
    txWidgets.forEach((w) => {
      const ident = sanitizeIdentifier(w);
      code += `            "${escapePythonString(w)}": round(${ident}_adc.read_u16() * 100.0 / 65535.0, 2),\n`;
    });
    code += `        }\n`;
    code += `        sys.stdout.write(json.dumps(payload) + "\\n")\n`;
  }

  return code;
}

/**
 * Pure JS mirror of the ESP32-S3 firmware's `writeJsonEscaped()` byte-level JSON escaper.
 * Escapes `"`, `\`, C0 controls (< 0x20), DEL (0x7F), and raw non-ASCII bytes (>= 0x80) as `\u00XX`.
 */
export function escapeEsp32JsonBytes(bytes: Uint8Array): string {
  const hex = '0123456789ABCDEF';
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x22) {
      out += '\\"';
    } else if (b === 0x5c) {
      out += '\\\\';
    } else if (b < 0x20 || b >= 0x7f) {
      out += `\\u00${hex[(b >> 4) & 0x0f]}${hex[b & 0x0f]}`;
    } else {
      out += String.fromCharCode(b);
    }
  }
  return out;
}

/**
 * Platform 5: ESP32-S3 Unified Wireless & RF Lab Firmware (v3.5)
 * Combines Slice 1 (async Wi-Fi 2.4 GHz + FreeRTOS-queued BLE adv scanner)
 * with Slice 2 (BLE NUS GATT benchmark server + LAN Wi-Fi OSB2 iperf-mini client).
 * Zero external libraries; compatible with Arduino-ESP32 Core 2.x and 3.x.
 */
export function generateEsp32WirelessRfCode(): string {
  return `/*
 * OpenSerial Studio v3.5 — Unified ESP32-S3 Wireless & RF Lab Firmware
 * Target: ESP32-S3 / ESP32 (Arduino-ESP32 Core 2.x, 3.x & 4.x)
 * Baudrate: 115200 bps (match OpenSerial Studio UART baudrate)
 * Dependencies: None (uses built-in <WiFi.h> + <WiFiUdp.h> + <BLE.h>/<BLEDevice.h> + FreeRTOS)
 *
 * Includes:
 *   1) Slice 1 RF Scanner: Async 2.4 GHz Wi-Fi AP scan + FreeRTOS-queued BLE adv scan
 *   2) Slice 2 BLE NUS GATT Bench: Web Bluetooth Echo RTT, TX Burst (OSBR ground-truth),
 *      RX Notify Stream, and negotiated ATT MTU report (OSBQ -> OSBM) — works over HTTPS with zero USB
 *   3) Slice 2 LAN Wi-Fi iperf-mini Client: TCP TX (OSB2TX/OSB2OK), TCP RX (OSB2RX),
 *      UDP Echo (OSB2 RTT/P95/RFC 3550 jitter/loss), and BLE Coex Stress mode
 *
 * IMPORTANT — Flash Partition Scheme:
 *   Wi-Fi + Bluedroid exceeds the default 1.2 MB app partition.
 *   Select Partition Scheme -> "Huge APP (3MB No OTA/1MB SPIFFS)"
 *   (CLI: --fqbn esp32:esp32:esp32s3:PartitionScheme=huge_app, or NimBLE-Arduino for smaller flash).
 *
 * Notes:
 *   - Built-in Bluedroid BLEScan reports legacy advertising packets only.
 *   - Core 2.x / 3.x / 4.x Auto-Adapter: uses <BLE.h> on Core 4.x (getValue(&len), ms scan duration)
 *     and <BLEDevice.h> getData()/getLength() on Core 2.x/3.x (never zero-arg getValue()).
 *   - Never calls notify() inside onWrite() callbacks (uses FreeRTOS bleTxQueue drained in loop()).
 *   - Zero Arduino String variable declarations in hot scan/bench paths.
 *   - Leave WIFI_STA_SSID empty ("") to run Scanner + Web Bluetooth GATT with zero Wi-Fi credentials.
 */

#define ENABLE_WIFI_BENCH 1  // Set 0 to exclude LAN Wi-Fi iperf-mini client
#define ENABLE_BLE_GATT   1  // Set 0 to exclude BLE NUS GATT benchmark server

// Optional Wi-Fi STA credentials (only required for LAN Wi-Fi iperf-mini benchmarks).
// Keep blank ("") if using RF Scanner + zero-USB Web Bluetooth GATT only.
static const char* WIFI_STA_SSID = "";
static const char* WIFI_STA_PASS = "";

#include <Arduino.h>
#if !defined(ESP_ARDUINO_VERSION_MAJOR) && defined(__has_include)
  #if __has_include(<esp_arduino_version.h>)
    #include <esp_arduino_version.h>
  #endif
#endif
#include <WiFi.h>
#include <esp_wifi.h>
#if ENABLE_WIFI_BENCH
#include <WiFiUdp.h>
#include <lwip/sockets.h>
#endif

#if defined(ESP_ARDUINO_VERSION_MAJOR)
  #if ESP_ARDUINO_VERSION_MAJOR >= 4
    #define OS_BLE_V4 1
  #else
    #define OS_BLE_V4 0
  #endif
#elif defined(__has_include)
  #if __has_include(<BLE.h>)
    #define OS_BLE_V4 1
  #else
    #define OS_BLE_V4 0
  #endif
#else
  #define OS_BLE_V4 0
#endif

#if OS_BLE_V4
#include <BLE.h>
#else
#include <BLEDevice.h>
#include <BLEScan.h>
#include <BLEAdvertisedDevice.h>
#if ENABLE_BLE_GATT
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#endif
#endif
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const uint32_t UART_BAUD = 115200; // Match OpenSerial Studio baudrate
static const size_t BLE_ADV_QUEUE_DEPTH = 32;

// ---------------------------------------------------------------------------
// Portable Little-Endian Helpers
// ---------------------------------------------------------------------------
static inline uint16_t readU16LE(const uint8_t* p) {
  return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}

static inline uint32_t readU32LE(const uint8_t* p) {
  return (uint32_t)p[0]
    | ((uint32_t)p[1] << 8)
    | ((uint32_t)p[2] << 16)
    | ((uint32_t)p[3] << 24);
}

static inline void writeU16LE(uint8_t* p, uint16_t v) {
  p[0] = (uint8_t)(v & 0xFF);
  p[1] = (uint8_t)((v >> 8) & 0xFF);
}

static inline void writeU32LE(uint8_t* p, uint32_t v) {
  p[0] = (uint8_t)(v & 0xFF);
  p[1] = (uint8_t)((v >> 8) & 0xFF);
  p[2] = (uint8_t)((v >> 16) & 0xFF);
  p[3] = (uint8_t)((v >> 24) & 0xFF);
}

// ---------------------------------------------------------------------------
// Slice 1: RF Scanner State & Queues
// ---------------------------------------------------------------------------
struct BleAdvRecord {
  char mac[18];
  uint8_t isRandom;
  char name[65];
  int8_t rssi;
  uint8_t hasTxPwr;
  int8_t txPwr;
  char svc[40];
  char mfg[65];
  uint32_t tMs;
};

static QueueHandle_t bleQueue = nullptr;
static volatile uint32_t droppedBleCount = 0;
static volatile bool bleScanning = false;

struct OsStrUtil {
  static void copyCstr(char* dst, size_t dstCap, const char* src, const char* fallback) {
    if (!dst || dstCap == 0) return;
    const char* s = (src != nullptr && src[0] != '\\0') ? src : fallback;
    if (!s) {
      dst[0] = '\\0';
      return;
    }
    strncpy(dst, s, dstCap - 1);
    dst[dstCap - 1] = '\\0';
  }

  template <typename TStr>
  static void copyTrunc(char* dst, size_t dstCap, const TStr& src, const char* fallback) {
    copyCstr(dst, dstCap, src.c_str(), fallback);
  }

  static void encodeMfgBytes(char* dst, size_t dstCap, const uint8_t* raw, size_t rawLen) {
    if (!dst || dstCap == 0) return;
    static const char HEX_DIGITS[] = "0123456789ABCDEF";
    size_t outPos = 0;
    if (raw != nullptr) {
      for (size_t i = 0; i < rawLen && outPos + 2 < dstCap; i++) {
        uint8_t b = raw[i];
        dst[outPos++] = HEX_DIGITS[(b >> 4) & 0x0F];
        dst[outPos++] = HEX_DIGITS[b & 0x0F];
      }
    }
    dst[outPos] = '\\0';
  }

  template <typename TStr>
  static void encodeMfgStr(char* dst, size_t dstCap, const TStr& rawStr) {
    encodeMfgBytes(dst, dstCap, reinterpret_cast<const uint8_t*>(rawStr.c_str()), rawStr.length());
  }
};

#if OS_BLE_V4
static BLEScan bleScanHandle;
static bool bleScanReady = false;
#else
static BLEScan* pBleScan = nullptr;
#endif
static char rxLineBuf[384];
static size_t rxLineLen = 0;
static char txLineBuf[512];

static uint8_t rfMode = 2; // 0 = wifi, 1 = ble, 2 = coex
static bool autoEnabled = true;
static uint32_t autoIntervalMs = 4000;
static uint32_t lastAutoTriggerMs = 0;
static uint32_t wifiScanSeq = 0;
static bool wifiScanning = false;

// ---------------------------------------------------------------------------
// Slice 2A: BLE NUS GATT Benchmark State (OSBQ/OSBM/OSBG/OSBT/OSBE/OSBR/OSBS/OSBN/OSBX)
// ---------------------------------------------------------------------------
#if ENABLE_BLE_GATT
static const char* BLE_DEVICE_NAME = "OpenSerial-S3";
static const char* BLE_NUS_SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
static const char* BLE_NUS_RX_CHAR_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
static const char* BLE_NUS_TX_CHAR_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
static const size_t BLE_TX_QUEUE_DEPTH = 16;

struct BleTxPacket {
  uint16_t len;
  uint8_t data[244];
};

#if OS_BLE_V4
static BLEServer bleServerHandle;
static BLECharacteristic nusTxChar;
static bool bleGattReady = false;
#else
static BLEServer* pBleServer = nullptr;
static BLECharacteristic* pNusTxChar = nullptr;
#endif
static QueueHandle_t bleTxQueue = nullptr;

static volatile bool bleGattConnected = false;
static volatile uint16_t bleGattConnId = 0;
static volatile uint16_t bleNegotiatedMtu = 23;
static volatile uint16_t bleMaxPayload = 20;
static volatile bool bleRestartAdvPending = false;
static volatile uint32_t bleRestartAdvAtMs = 0;
static volatile bool blePauseScanPending = false;

// TX Burst receiver ground-truth state
static volatile bool bleTxBurstActive = false;
static volatile uint32_t bleTxStartMs = 0;
static volatile uint32_t bleTxRxPkts = 0;
static volatile uint32_t bleTxRxBytes = 0;
static volatile uint32_t bleTxLostPkts = 0;
static volatile uint32_t bleTxLastSeq = 0;
static volatile bool bleTxHasSeq = false;

// RX Notify Stream state (driven from loop())
static volatile bool bleRxStreamActive = false;
static volatile uint16_t bleRxStreamLen = 20;
static volatile uint16_t bleRxStreamPaceMs = 15;
static volatile uint32_t bleRxStreamEndMs = 0;
static volatile uint32_t bleRxStreamNextMs = 0;
static volatile uint32_t bleRxStreamSeq = 0;

static void updateNegotiatedMtu(uint16_t rawMtu) {
  uint16_t mtu = rawMtu;
  if (mtu < 23) mtu = 23;
  if (mtu > 517) mtu = 517;
  uint16_t maxP = (mtu > 23) ? (uint16_t)(mtu - 3) : 20;
  if (maxP < 20) maxP = 20;
  if (maxP > 244) maxP = 244;
  bleNegotiatedMtu = mtu;
  bleMaxPayload = maxP;
}

static void enqueueBlePacket(const uint8_t* data, size_t len) {
  if (bleTxQueue == nullptr || !bleGattConnected || len == 0) return;
  BleTxPacket pkt;
  uint16_t cap = bleMaxPayload;
  if (cap < 20) cap = 20;
  if (cap > 244) cap = 244;
  pkt.len = (uint16_t)(len > cap ? cap : len);
  memcpy(pkt.data, data, pkt.len);
  xQueueSend(bleTxQueue, &pkt, 0);
}

static uint16_t bleGetPeerMtu(uint16_t connId) {
#if OS_BLE_V4
  return bleGattReady ? bleServerHandle.getPeerMTU(connId) : 23;
#else
  return (pBleServer != nullptr) ? pBleServer->getPeerMTU(connId) : 23;
#endif
}

static bool bleHasTxHandle() {
#if OS_BLE_V4
  return bleGattReady;
#else
  return pNusTxChar != nullptr;
#endif
}

static void bleNusTxNotify(const uint8_t* data, size_t len) {
  if (!data || len == 0 || !bleGattConnected) return;
#if OS_BLE_V4
  if (bleGattReady) {
    nusTxChar.notify(data, len);
  }
#else
  if (pNusTxChar != nullptr) {
    pNusTxChar->setValue(const_cast<uint8_t*>(data), len);
    pNusTxChar->notify();
  }
#endif
}

static void enqueueBleMtuReport() {
  if (bleGattConnected) {
    uint16_t peerMtu = bleGetPeerMtu(bleGattConnId);
    if (peerMtu >= 23 && peerMtu <= 517) {
      updateNegotiatedMtu(peerMtu);
    }
  }
  uint8_t frame[8];
  frame[0] = 'O'; frame[1] = 'S'; frame[2] = 'B'; frame[3] = 'M';
  writeU16LE(frame + 4, bleNegotiatedMtu);
  writeU16LE(frame + 6, bleMaxPayload);
  enqueueBlePacket(frame, sizeof(frame));
}

static void onBleGattConnect(uint16_t connId, uint16_t peerMtu) {
  bleGattConnected = true;
  bleGattConnId = connId;
  updateNegotiatedMtu(peerMtu);
  bleTxBurstActive = false;
  bleRxStreamActive = false;
  blePauseScanPending = true;
}

static void onBleGattDisconnect() {
  bleGattConnected = false;
  bleTxBurstActive = false;
  bleRxStreamActive = false;
  updateNegotiatedMtu(23);
  bleRestartAdvPending = true;
  bleRestartAdvAtMs = millis() + 150;
}

static void onBleGattMtuChanged(uint16_t mtu) {
  updateNegotiatedMtu(mtu);
  enqueueBleMtuReport();
}

static void handleNusRxWrite(const uint8_t* data, size_t len) {
  if (!data || len < 4) return;

  // 1) OSBQ: Negotiated ATT MTU Query -> enqueue 8-byte OSBM
  if (memcmp(data, "OSBQ", 4) == 0) {
    enqueueBleMtuReport();
    return;
  }

  // 2) OSBG: Echo RTT frame -> mirror verbatim via bleTxQueue (notify only in loop())
  if (memcmp(data, "OSBG", 4) == 0 && len >= 12) {
    enqueueBlePacket(data, len);
    return;
  }

  // 3) OSBT: TX Burst packet -> update receiver ground-truth counters
  if (memcmp(data, "OSBT", 4) == 0 && len >= 8) {
    uint32_t seq = readU32LE(data + 4);
    if (!bleTxBurstActive || seq == 0) {
      bleTxBurstActive = true;
      bleTxStartMs = millis();
      bleTxRxPkts = 0;
      bleTxRxBytes = 0;
      bleTxLostPkts = 0;
      bleTxLastSeq = 0;
      bleTxHasSeq = false;
    }
    if (bleTxHasSeq && seq > bleTxLastSeq + 1) {
      bleTxLostPkts += (seq - bleTxLastSeq - 1);
    }
    bleTxLastSeq = seq;
    bleTxHasSeq = true;
    bleTxRxPkts = bleTxRxPkts + 1;
    bleTxRxBytes += (uint32_t)len;
    return;
  }

  // 4) OSBE: TX Burst End -> enqueue 20-byte OSBR receiver ground-truth report
  if (memcmp(data, "OSBE", 4) == 0 && len >= 8) {
    uint32_t totalSent = readU32LE(data + 4);
    uint32_t durMs = bleTxBurstActive ? (millis() - bleTxStartMs) : 1;
    if (durMs == 0) durMs = 1;
    uint32_t rxPkts = bleTxRxPkts;
    uint32_t rxBytes = bleTxRxBytes;
    uint32_t lostPkts = bleTxLostPkts;
    if (totalSent > rxPkts && (totalSent - rxPkts) > lostPkts) {
      lostPkts = totalSent - rxPkts;
    }
    bleTxBurstActive = false;

    uint8_t report[20];
    report[0] = 'O'; report[1] = 'S'; report[2] = 'B'; report[3] = 'R';
    writeU32LE(report + 4, rxPkts);
    writeU32LE(report + 8, rxBytes);
    writeU32LE(report + 12, lostPkts);
    writeU32LE(report + 16, durMs);
    enqueueBlePacket(report, sizeof(report));
    return;
  }

  // 5) OSBS: Start RX Notify Stream (payloadLen:u16LE, durationMs:u16LE, paceMs:u16LE)
  if (memcmp(data, "OSBS", 4) == 0 && len >= 10) {
    uint16_t reqLen = readU16LE(data + 4);
    uint16_t durMs = readU16LE(data + 6);
    uint16_t paceMs = readU16LE(data + 8);
    uint16_t maxP = bleMaxPayload;
    if (reqLen < 12) reqLen = 12;
    if (reqLen > maxP) reqLen = maxP;
    if (durMs < 500) durMs = 500;
    if (durMs > 30000) durMs = 30000;
    if (paceMs > 1000) paceMs = 1000;

    bleRxStreamLen = reqLen;
    bleRxStreamPaceMs = paceMs;
    bleRxStreamSeq = 0;
    bleRxStreamEndMs = millis() + (uint32_t)durMs;
    bleRxStreamNextMs = millis();
    bleRxStreamActive = true;
    return;
  }

  // 6) OSBX: Stop RX Notify Stream
  if (memcmp(data, "OSBX", 4) == 0) {
    bleRxStreamActive = false;
    const uint8_t stopFrame[4] = { 'O', 'S', 'B', 'X' };
    enqueueBlePacket(stopFrame, sizeof(stopFrame));
  }
}

#if !OS_BLE_V4
class RfGattServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) override {
    uint16_t connId = pServer ? pServer->getConnId() : 0;
    uint16_t peerMtu = pServer ? pServer->getPeerMTU(connId) : 23;
    onBleGattConnect(connId, peerMtu);
  }

  void onDisconnect(BLEServer* pServer) override {
    (void)pServer;
    onBleGattDisconnect();
  }

  void onMtuChanged(BLEServer* pServer, esp_ble_gatts_cb_param_t* param) {
    (void)pServer;
    if (param != nullptr) {
      onBleGattMtuChanged(param->mtu.mtu);
    }
  }
};

class RfNusRxCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* pCharacteristic) override {
    if (!pCharacteristic) return;
    // Arduino-ESP32 Core 2.x & 3.x safe raw byte access (never uses getValue())
    const uint8_t* data = pCharacteristic->getData();
    size_t len = pCharacteristic->getLength();
    handleNusRxWrite(data, len);
  }
};

static RfGattServerCallbacks gattServerCallbacks;
static RfNusRxCallbacks nusRxCallbacks;
#endif // !OS_BLE_V4

static void drainBleTxQueue() {
  if (!bleTxQueue || !bleHasTxHandle()) return;
  BleTxPacket pkt;
  while (xQueueReceive(bleTxQueue, &pkt, 0) == pdTRUE) {
    if (bleGattConnected && pkt.len > 0) {
      bleNusTxNotify(pkt.data, pkt.len);
    }
  }
}

static void stepBleRxStream() {
  if (!bleRxStreamActive) return;
  if (!bleGattConnected || !bleHasTxHandle()) {
    bleRxStreamActive = false;
    return;
  }
  uint32_t now = millis();
  if ((int32_t)(now - bleRxStreamEndMs) >= 0) {
    bleRxStreamActive = false;
    uint8_t stopFrame[4] = { 'O', 'S', 'B', 'X' };
    bleNusTxNotify(stopFrame, sizeof(stopFrame));
    return;
  }
  if ((int32_t)(now - bleRxStreamNextMs) < 0) return;

  uint16_t len = bleRxStreamLen;
  if (len < 12) len = 12;
  if (len > bleMaxPayload) len = bleMaxPayload;
  uint8_t buf[244];
  buf[0] = 'O'; buf[1] = 'S'; buf[2] = 'B'; buf[3] = 'N';
  uint32_t seq = bleRxStreamSeq;
  bleRxStreamSeq = seq + 1;
  writeU32LE(buf + 4, seq);
  writeU32LE(buf + 8, (uint32_t)micros());
  for (uint16_t i = 12; i < len; i++) {
    buf[i] = (uint8_t)(0x55 ^ i);
  }
  bleNusTxNotify(buf, len);
  uint16_t stepMs = bleRxStreamPaceMs > 0 ? bleRxStreamPaceMs : 1;
  bleRxStreamNextMs = now + stepMs;
}
#endif // ENABLE_BLE_GATT

// ---------------------------------------------------------------------------
// Slice 2B: LAN Wi-Fi OSB2 iperf-mini Client State Machine
// ---------------------------------------------------------------------------
#if ENABLE_WIFI_BENCH
enum WifiBenchPhase : uint8_t {
  WB_IDLE = 0,
  WB_CONNECT_STA,
  WB_TCP_TX,
  WB_TCP_TX_ACK,
  WB_TCP_RX,
  WB_UDP_ECHO,
  WB_UDP_DRAIN
};

static WifiBenchPhase wbPhase = WB_IDLE;
static uint8_t wbProto = 0; // 0 = tcp_tx, 1 = tcp_rx, 2 = udp_echo
static char wbHost[64] = { 0 };
static uint16_t wbPort = 8766;
static uint32_t wbDurationMs = 10000;
static uint16_t wbChunkBytes = 1460;
static uint16_t wbPps = 50;
static bool wbCoex = false;
static bool wbSavedAutoEnabled = true;

static WiFiClient wbTcpClient;
static WiFiUDP wbUdp;
static uint8_t wbIoBuf[4096];

static uint32_t wbPhaseStartMs = 0;
static uint32_t wbRunStartMs = 0;
static uint32_t wbLastSampleMs = 0;
static uint32_t wbSampleSeq = 0;
static uint64_t wbWindowBytes = 0;
static uint64_t wbTotalBytes = 0;
static float wbPeakMbps = 0.0f;
static int32_t wbRssiSum = 0;
static uint32_t wbRssiCount = 0;

// TCP TX OSB2OK ack accumulator
static uint8_t wbAckBuf[16];
static size_t wbAckLen = 0;

// UDP Echo metrics (RTT, P95, RFC 3550 jitter, loss)
static uint32_t wbUdpNextSendUs = 0;
static uint32_t wbUdpIntervalUs = 20000;
static uint32_t wbUdpTxSeq = 0;
static uint32_t wbUdpRxPkts = 0;
static uint32_t wbUdpWinTxPkts = 0;
static uint32_t wbUdpWinRxPkts = 0;
static float wbRttMinMs = 0.0f;
static double wbRttSumMs = 0.0;
static float wbLastRttMs = 0.0f;
static bool wbHasRtt = false;
static float wbJitterMs = 0.0f;
static float wbPrevTransitMs = 0.0f;
static float wbRttRing[128];
static size_t wbRttRingCount = 0;
static size_t wbRttRingPos = 0;

static const char* wbProtoToStr(uint8_t p) {
  if (p == 1) return "tcp_rx";
  if (p == 2) return "udp_echo";
  return "tcp_tx";
}

static void formatLocalIp(char* dst, size_t cap) {
  if (WiFi.status() == WL_CONNECTED) {
    IPAddress ip = WiFi.localIP();
    snprintf(dst, cap, "%u.%u.%u.%u", ip[0], ip[1], ip[2], ip[3]);
  } else {
    dst[0] = '\\0';
  }
}

static float computeRttP95(const float* samples, size_t count) {
  if (count == 0) return 0.0f;
  float sorted[128];
  size_t n = count > 128 ? 128 : count;
  for (size_t i = 0; i < n; i++) sorted[i] = samples[i];
  for (size_t i = 1; i < n; i++) {
    float key = sorted[i];
    size_t j = i;
    while (j > 0 && sorted[j - 1] > key) {
      sorted[j] = sorted[j - 1];
      j--;
    }
    sorted[j] = key;
  }
  if (n == 1) return sorted[0];
  float idx = (float)(n - 1) * 0.95f;
  size_t lo = (size_t)idx;
  size_t hi = (lo + 1 < n) ? (lo + 1) : lo;
  float frac = idx - (float)lo;
  return sorted[lo] + (sorted[hi] - sorted[lo]) * frac;
}
#endif // ENABLE_WIFI_BENCH

static const char* modeToStr(uint8_t m) {
  if (m == 0) return "wifi";
  if (m == 1) return "ble";
  return "coex";
}

static const char* authModeToStr(wifi_auth_mode_t auth) {
  switch (auth) {
    case WIFI_AUTH_OPEN: return "OPEN";
    case WIFI_AUTH_WEP: return "WEP";
    case WIFI_AUTH_WPA_PSK: return "WPA";
    case WIFI_AUTH_WPA2_PSK: return "WPA2";
    case WIFI_AUTH_WPA_WPA2_PSK: return "WPA/WPA2";
    case WIFI_AUTH_WPA3_PSK: return "WPA3";
    case WIFI_AUTH_WPA2_WPA3_PSK: return "WPA2/WPA3";
    default: return "WPA2-ENT";
  }
}

static const char* secondChanToStr(wifi_second_chan_t sec) {
  if (sec == WIFI_SECOND_CHAN_ABOVE) return "above";
  if (sec == WIFI_SECOND_CHAN_BELOW) return "below";
  return "none";
}

/**
 * Escapes raw bytes (including raw non-UTF-8 802.11 SSID octets >= 0x80) into valid JSON text.
 */
static size_t writeJsonEscaped(char* dst, size_t dstCap, const uint8_t* src, size_t srcLen) {
  static const char HEX_DIGITS[] = "0123456789ABCDEF";
  size_t pos = 0;
  if (dstCap == 0) return 0;

  for (size_t i = 0; i < srcLen; i++) {
    uint8_t b = src[i];
    if (b == 0x22 || b == 0x5C) {
      if (pos + 2 >= dstCap) break;
      dst[pos++] = '\\\\';
      dst[pos++] = (char)b;
    } else if (b < 0x20 || b >= 0x7F) {
      if (pos + 6 >= dstCap) break;
      dst[pos++] = '\\\\';
      dst[pos++] = 'u';
      dst[pos++] = '0';
      dst[pos++] = '0';
      dst[pos++] = HEX_DIGITS[(b >> 4) & 0x0F];
      dst[pos++] = HEX_DIGITS[b & 0x0F];
    } else {
      if (pos + 1 >= dstCap) break;
      dst[pos++] = (char)b;
    }
  }
  dst[pos] = '\\0';
  return pos;
}

static void emitRfStatus() {
  int n = snprintf(
    txLineBuf,
    sizeof(txLineBuf),
    "{\\"rf\\":\\"rf_status\\",\\"mode\\":\\"%s\\",\\"scanning\\":%s,\\"auto\\":%s,\\"dropped\\":%lu,\\"t_ms\\":%lu}\\n",
    modeToStr(rfMode),
    (wifiScanning || bleScanning) ? "true" : "false",
    autoEnabled ? "true" : "false",
    (unsigned long)droppedBleCount,
    (unsigned long)millis()
  );
  if (n > 0) Serial.write((const uint8_t*)txLineBuf, (size_t)n);
}

#if ENABLE_WIFI_BENCH
static void emitWifiBenchStatus(const char* stateStr, const char* errMsg) {
  char escapedHost[128];
  char escapedErr[192];
  char ipBuf[20];
  writeJsonEscaped(escapedHost, sizeof(escapedHost), (const uint8_t*)wbHost, strlen(wbHost));
  writeJsonEscaped(escapedErr, sizeof(escapedErr), (const uint8_t*)(errMsg ? errMsg : ""), errMsg ? strlen(errMsg) : 0);
  formatLocalIp(ipBuf, sizeof(ipBuf));
  int rssi = (WiFi.status() == WL_CONNECTED) ? WiFi.RSSI() : 0;

  int n = snprintf(
    txLineBuf,
    sizeof(txLineBuf),
    "{\\"rf\\":\\"rf_bench_status\\",\\"state\\":\\"%s\\",\\"proto\\":\\"%s\\",\\"host\\":\\"%s\\",\\"port\\":%u,\\"wifi_ip\\":\\"%s\\",\\"rssi\\":%d,\\"coex\\":%s,\\"err\\":\\"%s\\",\\"t_ms\\":%lu}\\n",
    stateStr,
    wbProtoToStr(wbProto),
    escapedHost,
    (unsigned)wbPort,
    ipBuf,
    rssi,
    wbCoex ? "true" : "false",
    escapedErr,
    (unsigned long)millis()
  );
  if (n > 0) Serial.write((const uint8_t*)txLineBuf, (size_t)n);
}

static void emitWifiBenchSample(float mbps, int rssi, uint64_t bytesInWindow) {
  wbSampleSeq++;
  if (mbps > wbPeakMbps) wbPeakMbps = mbps;
  if (rssi < 0 && rssi >= -120) {
    wbRssiSum += rssi;
    wbRssiCount++;
  }

  int n = 0;
  if (wbProto == 2) {
    float lossPct = 0.0f;
    if (wbUdpWinTxPkts > 0) {
      int32_t lost = (int32_t)wbUdpWinTxPkts - (int32_t)wbUdpWinRxPkts;
      if (lost < 0) lost = 0;
      lossPct = (100.0f * (float)lost) / (float)wbUdpWinTxPkts;
    }
    if (wbHasRtt) {
      float p95 = computeRttP95(wbRttRing, wbRttRingCount);
      n = snprintf(
        txLineBuf,
        sizeof(txLineBuf),
        "{\\"rf\\":\\"rf_bench_sample\\",\\"proto\\":\\"udp_echo\\",\\"seq\\":%lu,\\"mbps\\":%.3f,\\"rssi\\":%d,\\"rtt_ms\\":%.2f,\\"rtt_min_ms\\":%.2f,\\"rtt_p95_ms\\":%.2f,\\"jitter_ms\\":%.2f,\\"loss_pct\\":%.2f,\\"bytes\\":%lu,\\"coex\\":%s,\\"t_ms\\":%lu}\\n",
        (unsigned long)wbSampleSeq,
        mbps,
        rssi,
        wbLastRttMs,
        wbRttMinMs,
        p95,
        wbJitterMs,
        lossPct,
        (unsigned long)bytesInWindow,
        wbCoex ? "true" : "false",
        (unsigned long)millis()
      );
    } else {
      n = snprintf(
        txLineBuf,
        sizeof(txLineBuf),
        "{\\"rf\\":\\"rf_bench_sample\\",\\"proto\\":\\"udp_echo\\",\\"seq\\":%lu,\\"mbps\\":%.3f,\\"rssi\\":%d,\\"rtt_ms\\":null,\\"rtt_min_ms\\":null,\\"rtt_p95_ms\\":null,\\"jitter_ms\\":null,\\"loss_pct\\":%.2f,\\"bytes\\":%lu,\\"coex\\":%s,\\"t_ms\\":%lu}\\n",
        (unsigned long)wbSampleSeq,
        mbps,
        rssi,
        lossPct,
        (unsigned long)bytesInWindow,
        wbCoex ? "true" : "false",
        (unsigned long)millis()
      );
    }
    wbUdpWinTxPkts = 0;
    wbUdpWinRxPkts = 0;
  } else {
    n = snprintf(
      txLineBuf,
      sizeof(txLineBuf),
      "{\\"rf\\":\\"rf_bench_sample\\",\\"proto\\":\\"%s\\",\\"seq\\":%lu,\\"mbps\\":%.3f,\\"rssi\\":%d,\\"rtt_ms\\":null,\\"rtt_min_ms\\":null,\\"rtt_p95_ms\\":null,\\"jitter_ms\\":null,\\"loss_pct\\":0.00,\\"bytes\\":%lu,\\"coex\\":%s,\\"t_ms\\":%lu}\\n",
      wbProtoToStr(wbProto),
      (unsigned long)wbSampleSeq,
      mbps,
      rssi,
      (unsigned long)bytesInWindow,
      wbCoex ? "true" : "false",
      (unsigned long)millis()
    );
  }
  if (n > 0) Serial.write((const uint8_t*)txLineBuf, (size_t)n);
}

static void finishWifiBench(bool emitSummary, const char* finalState, const char* errMsg, uint64_t summaryBytes, uint32_t summaryDurMs) {
  wbTcpClient.stop();
  wbUdp.stop();
  wbPhase = WB_IDLE;

  if (emitSummary) {
    uint32_t dur = summaryDurMs > 0 ? summaryDurMs : 1;
    float avgMbps = ((float)summaryBytes * 8.0f) / ((float)dur * 1000.0f);
    if (avgMbps > wbPeakMbps) wbPeakMbps = avgMbps;
    int avgRssi = wbRssiCount > 0 ? (int)(wbRssiSum / (int32_t)wbRssiCount) : ((WiFi.status() == WL_CONNECTED) ? WiFi.RSSI() : 0);

    int n = 0;
    if (wbProto == 2 && wbHasRtt) {
      float avgRtt = wbUdpRxPkts > 0 ? (float)(wbRttSumMs / (double)wbUdpRxPkts) : wbLastRttMs;
      float p95 = computeRttP95(wbRttRing, wbRttRingCount);
      float lossPct = 0.0f;
      if (wbUdpTxSeq > 0) {
        int32_t lost = (int32_t)wbUdpTxSeq - (int32_t)wbUdpRxPkts;
        if (lost < 0) lost = 0;
        lossPct = (100.0f * (float)lost) / (float)wbUdpTxSeq;
      }
      n = snprintf(
        txLineBuf,
        sizeof(txLineBuf),
        "{\\"rf\\":\\"rf_bench_summary\\",\\"proto\\":\\"udp_echo\\",\\"duration_ms\\":%lu,\\"avg_mbps\\":%.3f,\\"peak_mbps\\":%.3f,\\"avg_rssi\\":%d,\\"rtt_min_ms\\":%.2f,\\"rtt_avg_ms\\":%.2f,\\"rtt_p95_ms\\":%.2f,\\"jitter_ms\\":%.2f,\\"loss_pct\\":%.2f,\\"total_bytes\\":%lu,\\"coex\\":%s,\\"t_ms\\":%lu}\\n",
        (unsigned long)dur,
        avgMbps,
        wbPeakMbps,
        avgRssi,
        wbRttMinMs,
        avgRtt,
        p95,
        wbJitterMs,
        lossPct,
        (unsigned long)summaryBytes,
        wbCoex ? "true" : "false",
        (unsigned long)millis()
      );
    } else {
      float lossPct = (wbProto == 2 && wbUdpTxSeq > 0) ? 100.0f : 0.0f;
      n = snprintf(
        txLineBuf,
        sizeof(txLineBuf),
        "{\\"rf\\":\\"rf_bench_summary\\",\\"proto\\":\\"%s\\",\\"duration_ms\\":%lu,\\"avg_mbps\\":%.3f,\\"peak_mbps\\":%.3f,\\"avg_rssi\\":%d,\\"rtt_min_ms\\":null,\\"rtt_avg_ms\\":null,\\"rtt_p95_ms\\":null,\\"jitter_ms\\":null,\\"loss_pct\\":%.2f,\\"total_bytes\\":%lu,\\"coex\\":%s,\\"t_ms\\":%lu}\\n",
        wbProtoToStr(wbProto),
        (unsigned long)dur,
        avgMbps,
        wbPeakMbps,
        avgRssi,
        lossPct,
        (unsigned long)summaryBytes,
        wbCoex ? "true" : "false",
        (unsigned long)millis()
      );
    }
    if (n > 0) Serial.write((const uint8_t*)txLineBuf, (size_t)n);
  }

  // Restore Slice 1 auto-scan setting cleanly after benchmark ends
  autoEnabled = wbSavedAutoEnabled;
  lastAutoTriggerMs = millis();
  emitWifiBenchStatus(finalState, errMsg);
  emitRfStatus();
}
#endif // ENABLE_WIFI_BENCH

struct OsBleUtil {
  template <typename TDev>
  static void enqueue(TDev& dev) {
    if (bleQueue == nullptr) return;
    BleAdvRecord rec;
    memset(&rec, 0, sizeof(rec));
    rec.tMs = millis();

    OsStrUtil::copyTrunc(rec.mac, sizeof(rec.mac), dev.getAddress().toString(), "00:00:00:00:00:00");
#if OS_BLE_V4
    BTAddress::Type addrType = dev.getAddressType();
    rec.isRandom = (addrType != BTAddress::Public && addrType != BTAddress::PublicID) ? 1 : 0;
#else
    rec.isRandom = (dev.getAddressType() != BLE_ADDR_TYPE_PUBLIC) ? 1 : 0;
#endif

    if (dev.haveName()) {
      OsStrUtil::copyTrunc(rec.name, sizeof(rec.name), dev.getName(), "");
    }

    rec.rssi = (int8_t)dev.getRSSI();
    if (dev.haveTXPower()) {
      rec.hasTxPwr = 1;
      rec.txPwr = (int8_t)dev.getTXPower();
    }

    if (dev.haveServiceUUID()) {
      OsStrUtil::copyTrunc(rec.svc, sizeof(rec.svc), dev.getServiceUUID().toString(), "");
    }

    if (dev.haveManufacturerData()) {
#if OS_BLE_V4
      size_t mfgLen = 0;
      const uint8_t* mfgRaw = dev.getManufacturerData(&mfgLen);
      OsStrUtil::encodeMfgBytes(rec.mfg, sizeof(rec.mfg), mfgRaw, mfgLen);
#else
      OsStrUtil::encodeMfgStr(rec.mfg, sizeof(rec.mfg), dev.getManufacturerData());
#endif
    }

    if (xQueueSend(bleQueue, &rec, 0) != pdTRUE) {
      droppedBleCount = droppedBleCount + 1;
    }
  }
};

#if !OS_BLE_V4
class RfBleCallbacks : public BLEAdvertisedDeviceCallbacks {
  void onResult(BLEAdvertisedDevice dev) override {
    OsBleUtil::enqueue(dev);
  }
};

static RfBleCallbacks bleCallbacks;

static void onBleScanDone(BLEScanResults results) {
  (void)results;
  bleScanning = false;
  if (pBleScan) pBleScan->clearResults();
}
#endif // !OS_BLE_V4

static void stopBleScanNow() {
  if (!bleScanning) return;
#if OS_BLE_V4
  if (bleScanReady) {
    bleScanHandle.stop();
  }
#else
  if (pBleScan) {
    pBleScan->stop();
  }
#endif
  bleScanning = false;
}

static void startAsyncWifiScan() {
  if (wifiScanning) return;
#if ENABLE_WIFI_BENCH
  if (wbPhase != WB_IDLE) return;
#endif
  int16_t rc = WiFi.scanNetworks(true /* async */, true /* show_hidden */);
  if (rc == WIFI_SCAN_RUNNING) {
    wifiScanning = true;
    emitRfStatus();
  }
}

static void startAsyncBleScan(uint32_t durationMs) {
#if OS_BLE_V4
  if (!bleScanReady || bleScanning) return;
  uint32_t clampedMs = durationMs < 500 ? 500 : (durationMs > 10000 ? 10000 : durationMs);
  bleScanning = true;
  BTStatus st = bleScanHandle.start(clampedMs, false);
  if (!st) {
    bleScanning = false;
  } else {
    emitRfStatus();
  }
#else
  if (!pBleScan || bleScanning) return;
  uint32_t clampedMs = durationMs < 500 ? 500 : (durationMs > 10000 ? 10000 : durationMs);
  uint32_t sec = (clampedMs + 999) / 1000;
  bleScanning = true;
  if (!pBleScan->start(sec, onBleScanDone, false)) {
    bleScanning = false;
  } else {
    emitRfStatus();
  }
#endif
}

static void pollWifiScan() {
  if (!wifiScanning) return;
  int16_t count = WiFi.scanComplete();
  if (count == WIFI_SCAN_RUNNING) return;

  wifiScanning = false;
  if (count < 0) {
    WiFi.scanDelete();
    emitRfStatus();
    return;
  }

  wifiScanSeq++;
  int n = snprintf(
    txLineBuf,
    sizeof(txLineBuf),
    "{\\"rf\\":\\"wifi_scan_start\\",\\"scan\\":%lu,\\"t_ms\\":%lu}\\n",
    (unsigned long)wifiScanSeq,
    (unsigned long)millis()
  );
  if (n > 0) Serial.write((const uint8_t*)txLineBuf, (size_t)n);

  char escapedSsid[200];
  char bssidStr[18];

  for (int16_t i = 0; i < count; i++) {
    const wifi_ap_record_t* ap = static_cast<const wifi_ap_record_t*>(WiFi.getScanInfoByIndex(i));
    if (!ap || ap->primary < 1 || ap->primary > 13) continue;

    size_t ssidLen = strnlen((const char*)ap->ssid, 32);
    writeJsonEscaped(escapedSsid, sizeof(escapedSsid), ap->ssid, ssidLen);
    snprintf(
      bssidStr,
      sizeof(bssidStr),
      "%02X:%02X:%02X:%02X:%02X:%02X",
      ap->bssid[0], ap->bssid[1], ap->bssid[2],
      ap->bssid[3], ap->bssid[4], ap->bssid[5]
    );

    n = snprintf(
      txLineBuf,
      sizeof(txLineBuf),
      "{\\"rf\\":\\"wifi_ap\\",\\"scan\\":%lu,\\"ssid\\":\\"%s\\",\\"bssid\\":\\"%s\\",\\"ch\\":%u,\\"sec\\":\\"%s\\",\\"rssi\\":%d,\\"auth\\":\\"%s\\",\\"t_ms\\":%lu}\\n",
      (unsigned long)wifiScanSeq,
      escapedSsid,
      bssidStr,
      (unsigned)ap->primary,
      secondChanToStr(ap->second),
      (int)ap->rssi,
      authModeToStr(ap->authmode),
      (unsigned long)millis()
    );
    if (n > 0) Serial.write((const uint8_t*)txLineBuf, (size_t)n);
  }

  n = snprintf(
    txLineBuf,
    sizeof(txLineBuf),
    "{\\"rf\\":\\"wifi_scan_end\\",\\"scan\\":%lu,\\"count\\":%d,\\"t_ms\\":%lu}\\n",
    (unsigned long)wifiScanSeq,
    (int)count,
    (unsigned long)millis()
  );
  if (n > 0) Serial.write((const uint8_t*)txLineBuf, (size_t)n);

  WiFi.scanDelete();
  emitRfStatus();
}

static void drainBleQueue() {
  if (bleQueue == nullptr) return;
  BleAdvRecord rec;
  char escapedName[260];
  char txPwrField[24];
  char svcField[64];

  while (xQueueReceive(bleQueue, &rec, 0) == pdTRUE) {
    writeJsonEscaped(escapedName, sizeof(escapedName), (const uint8_t*)rec.name, strlen(rec.name));

    if (rec.hasTxPwr) {
      snprintf(txPwrField, sizeof(txPwrField), ",\\"tx_pwr\\":%d", (int)rec.txPwr);
    } else {
      txPwrField[0] = '\\0';
    }

    if (rec.svc[0] != '\\0') {
      snprintf(svcField, sizeof(svcField), "[\\"%s\\"]", rec.svc);
    } else {
      strncpy(svcField, "[]", sizeof(svcField));
    }

    int n = snprintf(
      txLineBuf,
      sizeof(txLineBuf),
      "{\\"rf\\":\\"ble_adv\\",\\"mac\\":\\"%s\\",\\"addr_type\\":\\"%s\\",\\"name\\":\\"%s\\",\\"rssi\\":%d%s,\\"adv_type\\":\\"ADV_IND\\",\\"svc\\":%s,\\"mfg\\":\\"%s\\",\\"t_ms\\":%lu}\\n",
      rec.mac,
      rec.isRandom ? "random" : "public",
      escapedName,
      (int)rec.rssi,
      txPwrField,
      svcField,
      rec.mfg,
      (unsigned long)rec.tMs
    );
    if (n > 0) Serial.write((const uint8_t*)txLineBuf, (size_t)n);
  }
}

#if ENABLE_WIFI_BENCH
static void beginWifiBenchTransport() {
  wbRunStartMs = millis();
  wbLastSampleMs = wbRunStartMs;
  wbSampleSeq = 0;
  wbWindowBytes = 0;
  wbTotalBytes = 0;
  wbPeakMbps = 0.0f;
  wbRssiSum = 0;
  wbRssiCount = 0;
  wbAckLen = 0;

  // Deterministic non-zero payload pattern
  for (size_t i = 0; i < sizeof(wbIoBuf); i++) {
    wbIoBuf[i] = (uint8_t)(0xA5 ^ (i & 0xFF));
  }

  if (wbCoex && !bleScanning) {
    startAsyncBleScan(2500);
  }

  if (wbProto == 2) {
    wbUdp.stop();
    if (!wbUdp.begin(0)) {
      finishWifiBench(false, "error", "UDP local socket bind failed", 0, 1);
      return;
    }
    wbUdpIntervalUs = wbPps > 0 ? (1000000UL / (uint32_t)wbPps) : 20000UL;
    wbUdpNextSendUs = micros();
    wbUdpTxSeq = 0;
    wbUdpRxPkts = 0;
    wbUdpWinTxPkts = 0;
    wbUdpWinRxPkts = 0;
    wbRttMinMs = 0.0f;
    wbRttSumMs = 0.0;
    wbLastRttMs = 0.0f;
    wbHasRtt = false;
    wbJitterMs = 0.0f;
    wbPrevTransitMs = 0.0f;
    wbRttRingCount = 0;
    wbRttRingPos = 0;
    wbPhase = WB_UDP_ECHO;
    emitWifiBenchStatus("running", "");
    return;
  }

  wbTcpClient.stop();
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  wbTcpClient.setConnectionTimeout(3000);
  wbTcpClient.setTimeout(3000);
#else
  wbTcpClient.setTimeout(3);
#endif
  if (!wbTcpClient.connect(wbHost, wbPort)) {
    finishWifiBench(false, "error", "TCP connect failed — verify Bridge --rf-bench & LAN firewall", 0, 1);
    return;
  }
  wbTcpClient.setNoDelay(true);

  uint8_t hdr[16];
  hdr[0] = 'O'; hdr[1] = 'S'; hdr[2] = 'B'; hdr[3] = '2';
  hdr[4] = (wbProto == 1) ? 'R' : 'T';
  hdr[5] = 'X';
  hdr[6] = 0; hdr[7] = 0;
  writeU32LE(hdr + 8, wbDurationMs);
  writeU32LE(hdr + 12, (uint32_t)wbChunkBytes);
  if (wbTcpClient.write(hdr, sizeof(hdr)) != sizeof(hdr)) {
    finishWifiBench(false, "error", "TCP OSB2 header write failed", 0, 1);
    return;
  }

  wbPhase = (wbProto == 1) ? WB_TCP_RX : WB_TCP_TX;
  emitWifiBenchStatus("running", "");
}

static bool isValidBenchHost(const char* host) {
  if (!host || host[0] == '\\0' || host[0] == '-' || host[0] == '.') return false;
  size_t len = strlen(host);
  if (len == 0 || len > 63 || host[len - 1] == '.') return false;
  for (size_t i = 0; i < len; i++) {
    char c = host[i];
    bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '-';
    if (!ok) return false;
    if (c == '.' && i + 1 < len && host[i + 1] == '.') return false;
  }
  return true;
}

static void startWifiBenchRequest(uint8_t proto, const char* host, uint16_t port, uint32_t durMs, uint16_t chunk, uint16_t pps, bool coex) {
  if (!isValidBenchHost(host)) {
    emitWifiBenchStatus("error", "Invalid benchmark host");
    return;
  }
  if (wbPhase != WB_IDLE) {
    finishWifiBench(false, "idle", "Replaced by new request", wbTotalBytes, millis() - wbRunStartMs);
  }

  // Save & pause Slice 1 auto-scan and cancel any in-flight Wi-Fi scan
  wbSavedAutoEnabled = autoEnabled;
  autoEnabled = false;
  if (wifiScanning) {
    WiFi.scanDelete();
    wifiScanning = false;
  }
  if (!coex && bleScanning) {
    stopBleScanNow();
  }

  wbProto = proto;
  strncpy(wbHost, host, sizeof(wbHost) - 1);
  wbHost[sizeof(wbHost) - 1] = '\\0';
  wbPort = port;
  wbDurationMs = durMs < 1000 ? 1000 : (durMs > 30000 ? 30000 : durMs);
  if (proto == 2) {
    wbChunkBytes = chunk < 12 ? 12 : (chunk > 1472 ? 1472 : chunk);
  } else {
    wbChunkBytes = chunk < 256 ? 256 : (chunk > sizeof(wbIoBuf) ? (uint16_t)sizeof(wbIoBuf) : chunk);
  }
  wbPps = pps < 1 ? 1 : (pps > 4000 ? 4000 : pps);
  wbCoex = coex;

  if (WIFI_STA_SSID[0] == '\\0' && WiFi.status() != WL_CONNECTED) {
    finishWifiBench(false, "error", "Set WIFI_STA_SSID in ESP32-S3 sketch and re-flash", 0, 1);
    return;
  }

  emitWifiBenchStatus("connecting", "");
  if (WiFi.status() == WL_CONNECTED) {
    beginWifiBenchTransport();
  } else {
    WiFi.begin(WIFI_STA_SSID, WIFI_STA_PASS);
    wbPhaseStartMs = millis();
    wbPhase = WB_CONNECT_STA;
  }
}

static void stepWifiBench() {
  if (wbPhase == WB_IDLE) return;
  uint32_t now = millis();

  // Keep BLE scanning active during Coex Stress mode
  if (wbCoex && wbPhase != WB_CONNECT_STA && !bleScanning) {
    startAsyncBleScan(2500);
  }

  if (wbPhase == WB_CONNECT_STA) {
    if (WiFi.status() == WL_CONNECTED) {
      beginWifiBenchTransport();
    } else if (now - wbPhaseStartMs >= 10000) {
      finishWifiBench(false, "error", "Wi-Fi STA connect timeout (check SSID/password)", 0, 1);
    }
    return;
  }

  if (wbPhase == WB_TCP_TX) {
    if (now - wbRunStartMs >= wbDurationMs) {
      // Half-close write side so Bridge RfBenchServer flushes 16-byte OSB2OK ground-truth ACK
      int sfd = wbTcpClient.fd();
      if (sfd >= 0) {
        shutdown(sfd, SHUT_WR);
      }
      wbPhaseStartMs = now;
      wbAckLen = 0;
      wbPhase = WB_TCP_TX_ACK;
      return;
    }
    if (!wbTcpClient.connected()) {
      finishWifiBench(true, "done", "", wbTotalBytes, now - wbRunStartMs);
      return;
    }
    for (int i = 0; i < 4; i++) {
      if (millis() - wbRunStartMs >= wbDurationMs) break;
      size_t wrote = wbTcpClient.write(wbIoBuf, wbChunkBytes);
      if (wrote == 0) break;
      wbWindowBytes += wrote;
      wbTotalBytes += wrote;
    }
    if (now - wbLastSampleMs >= 500) {
      uint32_t winMs = now - wbLastSampleMs;
      float mbps = ((float)wbWindowBytes * 8.0f) / ((float)winMs * 1000.0f);
      emitWifiBenchSample(mbps, WiFi.RSSI(), wbWindowBytes);
      wbWindowBytes = 0;
      wbLastSampleMs = now;
    }
    return;
  }

  if (wbPhase == WB_TCP_TX_ACK) {
    while (wbTcpClient.available() > 0 && wbAckLen < sizeof(wbAckBuf)) {
      int b = wbTcpClient.read();
      if (b < 0) break;
      wbAckBuf[wbAckLen++] = (uint8_t)b;
    }
    if (wbAckLen >= 16) {
      if (memcmp(wbAckBuf, "OSB2OK", 6) == 0) {
        uint32_t srvBytes = readU32LE(wbAckBuf + 8);
        uint32_t srvMs = readU32LE(wbAckBuf + 12);
        finishWifiBench(true, "done", "", srvBytes > 0 ? srvBytes : wbTotalBytes, srvMs > 0 ? srvMs : (now - wbRunStartMs));
      } else {
        finishWifiBench(true, "done", "", wbTotalBytes, now - wbRunStartMs);
      }
      return;
    }
    if (!wbTcpClient.connected() || (now - wbPhaseStartMs >= 1200)) {
      finishWifiBench(true, "done", "", wbTotalBytes, now - wbRunStartMs);
    }
    return;
  }

  if (wbPhase == WB_TCP_RX) {
    for (int i = 0; i < 8; i++) {
      int avail = wbTcpClient.available();
      if (avail <= 0) break;
      size_t toRead = (size_t)avail > sizeof(wbIoBuf) ? sizeof(wbIoBuf) : (size_t)avail;
      int got = wbTcpClient.read(wbIoBuf, toRead);
      if (got <= 0) break;
      wbWindowBytes += (uint64_t)got;
      wbTotalBytes += (uint64_t)got;
    }
    if (now - wbLastSampleMs >= 500) {
      uint32_t winMs = now - wbLastSampleMs;
      float mbps = ((float)wbWindowBytes * 8.0f) / ((float)winMs * 1000.0f);
      emitWifiBenchSample(mbps, WiFi.RSSI(), wbWindowBytes);
      wbWindowBytes = 0;
      wbLastSampleMs = now;
    }
    if ((!wbTcpClient.connected() && wbTcpClient.available() <= 0) || (now - wbRunStartMs >= wbDurationMs + 1500)) {
      finishWifiBench(true, "done", "", wbTotalBytes, now - wbRunStartMs);
    }
    return;
  }

  if (wbPhase == WB_UDP_ECHO || wbPhase == WB_UDP_DRAIN) {
    // Receive echoed OSB2 packets
    for (int i = 0; i < 8; i++) {
      int pktLen = wbUdp.parsePacket();
      if (pktLen <= 0) break;
      int readLen = wbUdp.read(wbIoBuf, pktLen > (int)sizeof(wbIoBuf) ? (int)sizeof(wbIoBuf) : pktLen);
      if (readLen >= 12 && memcmp(wbIoBuf, "OSB2", 4) == 0) {
        uint32_t sentUs = readU32LE(wbIoBuf + 8);
        uint32_t rttUs = (uint32_t)(micros() - sentUs);
        float rttMs = (float)rttUs / 1000.0f;
        wbUdpRxPkts++;
        wbUdpWinRxPkts++;
        wbWindowBytes += (uint64_t)readLen;
        wbTotalBytes += (uint64_t)readLen;
        wbLastRttMs = rttMs;
        wbRttSumMs += (double)rttMs;
        if (!wbHasRtt || rttMs < wbRttMinMs) {
          wbRttMinMs = rttMs;
        }
        if (wbHasRtt) {
          float delta = fabsf(rttMs - wbPrevTransitMs);
          wbJitterMs += (delta - wbJitterMs) / 16.0f; // RFC 3550 EWMA jitter
        }
        wbPrevTransitMs = rttMs;
        wbHasRtt = true;
        wbRttRing[wbRttRingPos] = rttMs;
        wbRttRingPos = (wbRttRingPos + 1) % 128;
        if (wbRttRingCount < 128) wbRttRingCount++;
      }
    }

    if (wbPhase == WB_UDP_ECHO) {
      if (now - wbRunStartMs >= wbDurationMs) {
        wbPhaseStartMs = now;
        wbPhase = WB_UDP_DRAIN;
        return;
      }
      uint32_t nowUs = micros();
      if ((int32_t)(nowUs - wbUdpNextSendUs) >= 0) {
        uint16_t pktSize = wbChunkBytes;
        wbIoBuf[0] = 'O'; wbIoBuf[1] = 'S'; wbIoBuf[2] = 'B'; wbIoBuf[3] = '2';
        writeU32LE(wbIoBuf + 4, wbUdpTxSeq++);
        writeU32LE(wbIoBuf + 8, nowUs);
        for (uint16_t k = 12; k < pktSize; k++) {
          wbIoBuf[k] = (uint8_t)(0x55 ^ k);
        }
        if (wbUdp.beginPacket(wbHost, wbPort)) {
          wbUdp.write(wbIoBuf, pktSize);
          wbUdp.endPacket();
          wbUdpWinTxPkts++;
        }
        wbUdpNextSendUs = nowUs + wbUdpIntervalUs;
      }
      if (now - wbLastSampleMs >= 500) {
        uint32_t winMs = now - wbLastSampleMs;
        float mbps = ((float)wbWindowBytes * 8.0f) / ((float)winMs * 1000.0f);
        emitWifiBenchSample(mbps, WiFi.RSSI(), wbWindowBytes);
        wbWindowBytes = 0;
        wbLastSampleMs = now;
      }
    } else if (now - wbPhaseStartMs >= 150) {
      finishWifiBench(true, "done", "", wbTotalBytes, wbDurationMs);
    }
  }
}
#endif // ENABLE_WIFI_BENCH

static bool extractIntField(const char* line, const char* key, int32_t* outVal) {
  const char* p = strstr(line, key);
  if (!p) return false;
  p = strchr(p + strlen(key), ':');
  if (!p) return false;
  p++;
  while (*p == ' ' || *p == '\\t') p++;
  char* endPtr = nullptr;
  long v = strtol(p, &endPtr, 10);
  if (endPtr == p) return false;
  *outVal = (int32_t)v;
  return true;
}

static bool extractStringField(const char* line, const char* key, char* dst, size_t dstCap) {
  if (!dst || dstCap == 0) return false;
  const char* p = strstr(line, key);
  if (!p) return false;
  p = strchr(p + strlen(key), ':');
  if (!p) return false;
  p++;
  while (*p == ' ' || *p == '\\t') p++;
  if (*p != '"') return false;
  p++;
  size_t out = 0;
  while (*p && *p != '"' && out + 1 < dstCap) {
    if (*p == '\\\\' && p[1] != '\\0') p++;
    dst[out++] = *p++;
  }
  dst[out] = '\\0';
  return out > 0;
}

static bool extractBoolField(const char* line, const char* key, bool* outVal) {
  const char* p = strstr(line, key);
  if (!p) return false;
  p = strchr(p + strlen(key), ':');
  if (!p) return false;
  p++;
  while (*p == ' ' || *p == '\\t') p++;
  if (strncmp(p, "true", 4) == 0) {
    *outVal = true;
    return true;
  }
  if (strncmp(p, "false", 5) == 0) {
    *outVal = false;
    return true;
  }
  return false;
}

static void handleCommandLine(const char* line) {
  if (strstr(line, "\\"rf_scan_wifi\\"") != nullptr) {
    startAsyncWifiScan();
  } else if (strstr(line, "\\"rf_scan_ble\\"") != nullptr) {
    int32_t dur = 3000;
    extractIntField(line, "\\"duration_ms\\"", &dur);
    startAsyncBleScan((uint32_t)(dur < 500 ? 500 : dur));
  } else if (strstr(line, "\\"rf_mode\\"") != nullptr) {
    if (strstr(line, "\\"wifi\\"") != nullptr) rfMode = 0;
    else if (strstr(line, "\\"ble\\"") != nullptr) rfMode = 1;
    else if (strstr(line, "\\"coex\\"") != nullptr) rfMode = 2;
    emitRfStatus();
  } else if (strstr(line, "\\"rf_auto\\"") != nullptr) {
    if (strstr(line, "true") != nullptr) autoEnabled = true;
    else if (strstr(line, "false") != nullptr) autoEnabled = false;
    int32_t iv = (int32_t)autoIntervalMs;
    if (extractIntField(line, "\\"interval_ms\\"", &iv)) {
      if (iv < 2000) iv = 2000;
      if (iv > 60000) iv = 60000;
      autoIntervalMs = (uint32_t)iv;
    }
    emitRfStatus();
#if ENABLE_WIFI_BENCH
  } else if (strstr(line, "\\"rf_bench_wifi\\"") != nullptr) {
    char hostBuf[64] = { 0 };
    char protoBuf[16] = { 0 };
    if (!extractStringField(line, "\\"host\\"", hostBuf, sizeof(hostBuf))) {
      emitWifiBenchStatus("error", "Missing host field");
      return;
    }
    uint8_t proto = 0;
    if (extractStringField(line, "\\"proto\\"", protoBuf, sizeof(protoBuf))) {
      if (strcmp(protoBuf, "tcp_rx") == 0) proto = 1;
      else if (strcmp(protoBuf, "udp_echo") == 0) proto = 2;
    }
    int32_t port = (proto == 2) ? 8767 : 8766;
    int32_t durMs = 10000;
    int32_t chunk = (proto == 2) ? 256 : 1460;
    int32_t pps = 50;
    bool coex = false;
    extractIntField(line, "\\"port\\"", &port);
    extractIntField(line, "\\"duration_ms\\"", &durMs);
    extractIntField(line, "\\"chunk_bytes\\"", &chunk);
    extractIntField(line, "\\"pps\\"", &pps);
    extractBoolField(line, "\\"coex\\"", &coex);
    if (port < 1 || port > 65535) port = (proto == 2) ? 8767 : 8766;
    startWifiBenchRequest(proto, hostBuf, (uint16_t)port, (uint32_t)durMs, (uint16_t)chunk, (uint16_t)pps, coex);
  } else if (strstr(line, "\\"rf_bench_stop\\"") != nullptr) {
    if (wbPhase != WB_IDLE) {
      finishWifiBench(false, "idle", "", wbTotalBytes, millis() - wbRunStartMs);
    } else {
      emitWifiBenchStatus("idle", "");
    }
#endif
  }
}

static void pollSerialCommands() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\\n' || c == '\\r') {
      if (rxLineLen > 0) {
        rxLineBuf[rxLineLen] = '\\0';
        handleCommandLine(rxLineBuf);
        rxLineLen = 0;
      }
    } else if (rxLineLen + 1 < sizeof(rxLineBuf)) {
      rxLineBuf[rxLineLen++] = c;
    } else {
      rxLineLen = 0; // Drop oversized malformed line
    }
  }
}

void setup() {
  Serial.begin(UART_BAUD);
  delay(200);

  WiFi.mode(WIFI_STA);
#if ENABLE_WIFI_BENCH
  if (WIFI_STA_SSID[0] != '\\0') {
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_STA_SSID, WIFI_STA_PASS);
  } else {
    WiFi.disconnect(true, false);
  }
#else
  WiFi.disconnect(true, false);
#endif

  bleQueue = xQueueCreate(BLE_ADV_QUEUE_DEPTH, sizeof(BleAdvRecord));
#if ENABLE_BLE_GATT
#if OS_BLE_V4
  BLE.begin(BLE_DEVICE_NAME);
  BLE.setMTU(247);

  bleTxQueue = xQueueCreate(BLE_TX_QUEUE_DEPTH, sizeof(BleTxPacket));
  bleServerHandle = BLE.createServer();
  bleServerHandle.advertiseOnDisconnect(false);
  bleServerHandle.onConnect([](BLEServer &srv, const BLEConnInfo &conn) {
    (void)srv;
    onBleGattConnect(conn.getHandle(), conn.getMTU());
  });
  bleServerHandle.onDisconnect([](BLEServer &srv, const BLEConnInfo &conn, uint8_t reason) {
    (void)srv;
    (void)conn;
    (void)reason;
    onBleGattDisconnect();
  });
  bleServerHandle.onMtuChanged([](BLEServer &srv, const BLEConnInfo &conn, uint16_t mtu) {
    (void)srv;
    (void)conn;
    onBleGattMtuChanged(mtu);
  });

  BLEService nusSvc = bleServerHandle.createService(BLEUUID(BLE_NUS_SERVICE_UUID));
  nusTxChar = nusSvc.createCharacteristic(
    BLEUUID(BLE_NUS_TX_CHAR_UUID),
    BLEProperty::Notify,
    BLEPermission::None
  );
  BLECharacteristic nusRxChar = nusSvc.createCharacteristic(
    BLEUUID(BLE_NUS_RX_CHAR_UUID),
    BLEProperty::Write | BLEProperty::WriteNR,
    BLEPermission::WriteOpen
  );
  nusRxChar.onWrite([](BLECharacteristic &chr, const BLEConnInfo &conn) {
    (void)conn;
    size_t len = 0;
    const uint8_t* data = chr.getValue(&len);
    handleNusRxWrite(data, len);
  });
  bleServerHandle.start();
  bleGattReady = true;

  BLEAdvertising adv = BLE.getAdvertising();
  adv.addServiceUUID(BLEUUID(BLE_NUS_SERVICE_UUID));
  adv.setScanResponse(true);
  adv.setMinPreferred(0x06);
  BLE.startAdvertising();
#else
  BLEDevice::init(BLE_DEVICE_NAME);
  BLEDevice::setMTU(247);

  bleTxQueue = xQueueCreate(BLE_TX_QUEUE_DEPTH, sizeof(BleTxPacket));
  pBleServer = BLEDevice::createServer();
  pBleServer->setCallbacks(&gattServerCallbacks);

  BLEService* pNusService = pBleServer->createService(BLE_NUS_SERVICE_UUID);
  pNusTxChar = pNusService->createCharacteristic(
    BLE_NUS_TX_CHAR_UUID,
    BLECharacteristic::PROPERTY_NOTIFY
  );
  pNusTxChar->addDescriptor(new BLE2902());

  BLECharacteristic* pNusRxChar = pNusService->createCharacteristic(
    BLE_NUS_RX_CHAR_UUID,
    BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR
  );
  pNusRxChar->setCallbacks(&nusRxCallbacks);
  pNusService->start();

  BLEAdvertising* pAdv = BLEDevice::getAdvertising();
  pAdv->addServiceUUID(BLE_NUS_SERVICE_UUID);
  pAdv->setScanResponse(true);
  pAdv->setMinPreferred(0x06);
  BLEDevice::startAdvertising();
#endif
#else
#if OS_BLE_V4
  BLE.begin("");
#else
  BLEDevice::init("");
#endif
#endif

#if OS_BLE_V4
  bleScanHandle = BLE.getScan();
  bleScanHandle.setActiveScan(true);
  bleScanHandle.setInterval(62);
  bleScanHandle.setWindow(50);
  bleScanHandle.setFilterDuplicates(false);
  bleScanHandle.onResult([](const BLEAdvertisedDevice &dev) {
    OsBleUtil::enqueue(dev);
  });
  bleScanHandle.onComplete([](BLEScan::Results &results) {
    (void)results;
    bleScanning = false;
    bleScanHandle.clearResults();
  });
  bleScanReady = true;
#else
  pBleScan = BLEDevice::getScan();
  pBleScan->setAdvertisedDeviceCallbacks(&bleCallbacks, true /* wantDuplicates */);
  pBleScan->setActiveScan(true);
  pBleScan->setInterval(100);
  pBleScan->setWindow(80);
#endif

  emitRfStatus();
  startAsyncWifiScan();
}

void loop() {
  pollSerialCommands();
  pollWifiScan();
  drainBleQueue();

#if ENABLE_BLE_GATT
  if (blePauseScanPending) {
    blePauseScanPending = false;
    if (wifiScanning) {
      WiFi.scanDelete();
      wifiScanning = false;
    }
    if (bleScanning) {
      stopBleScanNow();
    }
  }
  drainBleTxQueue();
  stepBleRxStream();
  if (bleRestartAdvPending && (int32_t)(millis() - bleRestartAdvAtMs) >= 0) {
    bleRestartAdvPending = false;
#if OS_BLE_V4
    BLE.startAdvertising();
#else
    BLEDevice::startAdvertising();
#endif
  }
#endif

#if ENABLE_WIFI_BENCH
  stepWifiBench();
#endif

  bool busyBench = false;
#if ENABLE_WIFI_BENCH
  if (wbPhase != WB_IDLE) busyBench = true;
#endif
#if ENABLE_BLE_GATT
  if (bleGattConnected || bleRxStreamActive) busyBench = true;
#endif

  uint32_t now = millis();
  if (!busyBench && autoEnabled && (now - lastAutoTriggerMs >= autoIntervalMs)) {
    lastAutoTriggerMs = now;
    if ((rfMode == 0 || rfMode == 2) && !wifiScanning) {
      startAsyncWifiScan();
    }
    if ((rfMode == 1 || rfMode == 2) && !bleScanning) {
      startAsyncBleScan(2000);
    }
  }

  if (busyBench) {
    yield();
  } else {
    delay(10);
  }
}
`;
}

