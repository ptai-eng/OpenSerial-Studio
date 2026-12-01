import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isExpectedReaderReleaseError,
  isDeviceLostError,
} from '../src/lib/serialErrors.ts';
import {
  parseUsbHexOrNumber,
  describeUsbDevice,
  scoreBaudSample,
  getSuggestedBaudCandidates,
  resolveAutoBufferSize,
  stepAutoBufferTracker,
  type AutoBufferTracker,
} from '../src/lib/autoSerial.ts';
import {
  filterPhysicalLinuxPorts,
  type LinuxSerialPortEntry,
} from '../bridge/httpServer.ts';

describe('OpenSerial Studio v3.3 — Serial Reader Error Classification', () => {
  it('suppresses expected reader release / cancellation errors while preserving genuine runtime failures', () => {
    // Any exception during intentional shutdown (keepReading = false) is expected
    assert.equal(isExpectedReaderReleaseError(new Error('Anything during close'), false), true);

    // AbortError during active loop
    const abortErr = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    assert.equal(isExpectedReaderReleaseError(abortErr, true), true);

    // Web Serial Default reader release messages (Chrome / Edge)
    assert.equal(isExpectedReaderReleaseError(new TypeError('Releasing Default reader'), true), true);
    assert.equal(isExpectedReaderReleaseError(new TypeError('This readable stream reader has been released; reader was released'), true), true);
    assert.equal(
      isExpectedReaderReleaseError(
        new TypeError('ReadableStreamDefaultReader cannot be acquired on a locked stream'),
        true,
      ),
      true,
    );

    // Genuine framing / parity / unexpected runtime errors while actively reading must surface
    assert.equal(isExpectedReaderReleaseError(new Error('Parity error'), true), false);
    assert.equal(
      isExpectedReaderReleaseError(
        Object.assign(new Error('The device has been lost.'), { name: 'NetworkError' }),
        true,
      ),
      false,
    );
  });

  it('identifies USB device-lost errors cleanly', () => {
    const netErr = Object.assign(new Error('Disconnected'), { name: 'NetworkError' });
    assert.equal(isDeviceLostError(netErr), true);
    assert.equal(isDeviceLostError(new Error('The device has been lost.')), true);
    assert.equal(isDeviceLostError(new Error('Releasing Default reader')), false);
    assert.equal(isDeviceLostError(null), false);
  });
});

describe('OpenSerial Studio v3.3 — USB VID/PID Identification & Baud Garbage Heuristic', () => {
  it('parses numeric Web Serial IDs and Bridge hex string IDs safely', () => {
    assert.equal(parseUsbHexOrNumber(0x303a), 0x303a);
    assert.equal(parseUsbHexOrNumber('303a'), 0x303a);
    assert.equal(parseUsbHexOrNumber('0x1A86'), 0x1a86);
    assert.equal(parseUsbHexOrNumber(''), undefined);
    assert.equal(parseUsbHexOrNumber('zzzz'), undefined);
    assert.equal(parseUsbHexOrNumber(-1), undefined);
    assert.equal(parseUsbHexOrNumber(0x10000), undefined);
    assert.equal(parseUsbHexOrNumber(null), undefined);
  });

  it('describes known UART bridges, marks Espressif 0x303A as native USB CDC, and handles unknown VIDs', () => {
    const espNative = describeUsbDevice({ usbVendorId: 0x303a, usbProductId: 0x1001 });
    assert.equal(espNative.chipLabel, 'Espressif Native USB');
    assert.equal(espNative.isNativeUsbCdc, true);
    assert.equal(espNative.suggestedBaud, 115200);

    const ch343 = describeUsbDevice({ vendorId: '1a86', productId: '55d3' });
    assert.equal(ch343.chipLabel, 'WCH CH343');
    assert.equal(ch343.isNativeUsbCdc, false);

    const ch9102 = describeUsbDevice({ vendorId: '0x1a86', productId: '0x55d4' });
    assert.equal(ch9102.chipLabel, 'WCH CH9102');

    const cp210x = describeUsbDevice({ usbVendorId: 0x10c4, usbProductId: 0xea60 });
    assert.equal(cp210x.chipLabel, 'Silicon Labs CP210x');
    assert.equal(cp210x.isNativeUsbCdc, false);

    const ftdi = describeUsbDevice({ usbVendorId: 0x0403 });
    assert.equal(ftdi.chipLabel, 'FTDI UART');

    const stlink = describeUsbDevice({ usbVendorId: 0x0483 });
    assert.equal(stlink.chipLabel, 'STMicroelectronics ST-Link');

    const rp2040 = describeUsbDevice({ usbVendorId: 0x2e8a });
    assert.equal(rp2040.chipLabel, 'Raspberry Pi RP2040');

    const arduino = describeUsbDevice({ usbVendorId: 0x2341 });
    assert.equal(arduino.chipLabel, 'Arduino USB Serial');

    const unknown = describeUsbDevice({ usbVendorId: 0x0cafe & 0xffff });
    assert.equal(unknown.chipLabel, 'USB CAFE');
    assert.equal(unknown.isNativeUsbCdc, false);

    const empty = describeUsbDevice(null);
    assert.equal(empty.chipLabel, null);
    assert.equal(empty.isNativeUsbCdc, false);
  });

  it('classifies clean ASCII/UTF-8, wrong-baud garbage, binary 0xAA 0x55 streams, and short buffers accurately', () => {
    const enc = new TextEncoder();

    // Insufficient sample (< 64 bytes)
    const shortSample = scoreBaudSample(enc.encode('{"Signal_V":1.23}\n'));
    assert.equal(shortSample.verdict, 'insufficient');

    // Clean JSON telemetry & valid UTF-8 text (>= 64 bytes)
    const cleanText = '{"Signal_V":3.1415,"Vibration_g":0.52,"Note":"Nhiệt độ ổn định"}\r\n'.repeat(2);
    const cleanScore = scoreBaudSample(enc.encode(cleanText));
    assert.equal(cleanScore.verdict, 'ok');
    assert.ok(cleanScore.printableRatio > 0.95);

    // Framing garbage (wrong baud rate -> high bytes, C0 controls, invalid UTF-8 sequences)
    const garbage = new Uint8Array(96);
    for (let i = 0; i < garbage.length; i++) {
      garbage[i] = i % 3 === 0 ? 0xff : i % 3 === 1 ? 0x02 : 0xfe;
    }
    const garbageScore = scoreBaudSample(garbage);
    assert.equal(garbageScore.verdict, 'garbage');
    assert.ok(garbageScore.printableRatio < 0.6);

    // Binary pixel stream carrying 0xAA 0x55 header must never be flagged as wrong baud
    const binaryFrame = new Uint8Array(80);
    binaryFrame[0] = 0xaa;
    binaryFrame[1] = 0x55;
    for (let i = 2; i < binaryFrame.length; i++) {
      binaryFrame[i] = 0xff;
    }
    const binaryScore = scoreBaudSample(binaryFrame);
    assert.equal(binaryScore.verdict, 'binary');
  });

  it('builds deduplicated baud suggestion candidates prioritizing 115200 when current baud differs', () => {
    const from9600 = getSuggestedBaudCandidates(9600);
    assert.equal(from9600[0], 115200);
    assert.ok(!from9600.includes(9600));

    const from115200 = getSuggestedBaudCandidates(115200);
    assert.ok(!from115200.includes(115200));
    assert.equal(from115200[0], 9600);
  });
});

describe('OpenSerial Studio v3.3 — Auto FFT Window Size (N) with Hysteresis & Debounce', () => {
  it('maps Fs buckets cleanly and applies ±15% hysteresis around boundaries', () => {
    // Initial cold selection (no currentN)
    assert.equal(resolveAutoBufferSize(10), 64);
    assert.equal(resolveAutoBufferSize(24), 64);
    assert.equal(resolveAutoBufferSize(25), 128);
    assert.equal(resolveAutoBufferSize(55), 128);
    assert.equal(resolveAutoBufferSize(56), 256);
    assert.equal(resolveAutoBufferSize(120), 256);
    assert.equal(resolveAutoBufferSize(121), 512);
    assert.equal(resolveAutoBufferSize(260), 512);
    assert.equal(resolveAutoBufferSize(261), 1024);

    // Zero / NaN preserves currentN (or defaults to 128)
    assert.equal(resolveAutoBufferSize(0, 256), 256);
    assert.equal(resolveAutoBufferSize(Number.NaN, 512), 512);
    assert.equal(resolveAutoBufferSize(-5), 128);

    // Hysteresis around 55 Hz boundary (128 <-> 256):
    // Upper threshold = 55 * 1.15 = 63.25 Hz; Lower threshold = 55 * 0.85 = 46.75 Hz
    assert.equal(resolveAutoBufferSize(60, 128), 128); // inside deadband -> stays 128
    assert.equal(resolveAutoBufferSize(64, 128), 256); // exceeds upper threshold -> upgrades
    assert.equal(resolveAutoBufferSize(50, 256), 256); // inside deadband -> stays 256
    assert.equal(resolveAutoBufferSize(46, 256), 128); // drops below lower threshold -> downgrades
  });

  it('commits Auto FFT N transitions only after the 3-second stability debounce window', () => {
    let tracker: AutoBufferTracker = { activeN: 128, pendingN: null, pendingSinceMs: null };

    // Jump to 200 Hz (target 512) at t = 1000 ms -> pending, not yet committed
    tracker = stepAutoBufferTracker(tracker, 200, 1000, 3000);
    assert.equal(tracker.activeN, 128);
    assert.equal(tracker.pendingN, 512);
    assert.equal(tracker.pendingSinceMs, 1000);

    // Still at 200 Hz after 2.5 s -> still pending
    tracker = stepAutoBufferTracker(tracker, 200, 3500, 3000);
    assert.equal(tracker.activeN, 128);
    assert.equal(tracker.pendingN, 512);

    // Transient drop back to 40 Hz resets pending timer
    tracker = stepAutoBufferTracker(tracker, 40, 3800, 3000);
    assert.equal(tracker.activeN, 128);
    assert.equal(tracker.pendingN, null);
    assert.equal(tracker.pendingSinceMs, null);

    // Sustained 200 Hz from t = 4000 ms -> commits at t = 7000 ms
    tracker = stepAutoBufferTracker(tracker, 200, 4000, 3000);
    assert.equal(tracker.activeN, 128);
    tracker = stepAutoBufferTracker(tracker, 200, 7000, 3000);
    assert.equal(tracker.activeN, 512);
    assert.equal(tracker.pendingN, null);
  });
});

describe('OpenSerial Studio v3.3 — Linux /dev/ttyS* Physical Port Filter', () => {
  it('hides inactive x86 /dev/ttyS* placeholders while keeping simulators, USB/ACM/AMA, by-id, metadata, and real SBC UARTs', () => {
    const dummyPorts: LinuxSerialPortEntry[] = Array.from({ length: 32 }, (_, idx) => ({
      path: `/dev/ttyS${idx}`,
      isVirtual: false,
    }));

    const ports: LinuxSerialPortEntry[] = [
      { path: 'sim://dsp_harmonics', isVirtual: true },
      { path: '/dev/ttyUSB0', manufacturer: 'WCH', vendorId: '1a86', productId: '55d3', isVirtual: false },
      { path: '/dev/ttyACM0', manufacturer: 'Espressif', vendorId: '303a', isVirtual: false },
      { path: '/dev/ttyAMA0', isVirtual: false },
      { path: '/dev/ttyTHS1', isVirtual: false },
      { path: '/dev/ttyS4', vendorId: '1234', isVirtual: false }, // has USB/PCI metadata
      ...dummyPorts,
    ];

    const byIdMap = new Map<string, string>([
      ['/dev/ttyS7', '/dev/serial/by-id/pci-custom-uart-0'],
    ]);

    const filtered = filterPhysicalLinuxPorts(ports, byIdMap, {
      hasRealDriver: (p) => p === '/dev/ttyS0', // simulates Raspberry Pi mini-UART
    });

    const paths = filtered.map((p) => p.path);
    assert.deepEqual(paths, [
      'sim://dsp_harmonics',
      '/dev/ttyUSB0',
      '/dev/ttyACM0',
      '/dev/ttyAMA0',
      '/dev/ttyTHS1',
      '/dev/ttyS4',
      '/dev/ttyS0',
      '/dev/ttyS7',
    ]);

    // Escape hatch (--show-all-ports) keeps all entries intact
    const all = filterPhysicalLinuxPorts(ports, byIdMap, { showAll: true });
    assert.equal(all.length, ports.length);
  });
});
