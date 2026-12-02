#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  generateEsp32WirelessRfCode,
  generateVirtualShieldArduinoCode,
} from '../src/lib/codegen/index.ts';
import {
  ESP32_S3_APP_OFFSET,
  ESP32_S3_BOOTLOADER_OFFSET,
  ESP32_S3_BOOT_APP0_OFFSET,
  ESP32_S3_PARTITIONS_OFFSET,
  validateFirmwareManifest,
} from '../src/lib/firmwareManifest.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUTPUT_FIRMWARE_DIR = path.join(ROOT_DIR, 'public', 'firmware');
const PKG_JSON_PATH = path.join(ROOT_DIR, 'package.json');

const BASE_ESP32S3_OPTIONS = 'FlashMode=dio,FlashSize=4M,PartitionScheme=huge_app,PSRAM=disabled';

function parseCliArgs(argv) {
  let versionOverride = '';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--version' && argv[i + 1]) {
      versionOverride = argv[++i].trim();
    }
  }
  return { versionOverride };
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function findFirstExisting(candidates) {
  for (const p of candidates) {
    if (p && fs.existsSync(p) && fs.statSync(p).isFile()) {
      return p;
    }
  }
  return null;
}

function locateEsp32BootApp0() {
  try {
    const raw = execFileSync('arduino-cli', ['core', 'list', '--format', 'json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const parsed = JSON.parse(raw);
    const platforms = Array.isArray(parsed) ? parsed : (parsed?.platforms ?? []);
    const esp32 = platforms.find((p) => p?.id === 'esp32:esp32');
    const installDir = esp32?.install_dir || esp32?.installed_dir;
    if (installDir) {
      const candidate = path.join(installDir, 'tools', 'partitions', 'boot_app0.bin');
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  } catch {
    // Fallback below if arduino-cli core list JSON format differs
  }
  return null;
}

function verifyPrerequisites() {
  try {
    execFileSync('arduino-cli', ['version'], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `arduino-cli is required on PATH to build ESP32-S3 firmware (${msg}). Install Arduino CLI 1.x+ and core esp32:esp32.`,
    );
  }
}

function compileAndPackageTarget({ targetDef, sketchSource, version, tmpRoot, coreBootApp0Path }) {
  const sketchName = targetDef.sketchName;
  const sketchDir = path.join(tmpRoot, 'sketches', targetDef.id, sketchName);
  const buildDir = path.join(tmpRoot, 'build', targetDef.id);
  const outDir = path.join(tmpRoot, 'out', targetDef.id);
  fs.mkdirSync(sketchDir, { recursive: true });
  fs.mkdirSync(buildDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const sketchPath = path.join(sketchDir, `${sketchName}.ino`);
  fs.writeFileSync(sketchPath, sketchSource, 'utf8');

  console.log(`[firmware:build] Compiling ${targetDef.id} (${targetDef.fqbn})...`);
  try {
    execFileSync(
      'arduino-cli',
      [
        'compile',
        '--fqbn',
        targetDef.fqbn,
        '--build-path',
        buildDir,
        '--output-dir',
        outDir,
        sketchDir,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (err) {
    const stdout = err && typeof err === 'object' && 'stdout' in err ? String(err.stdout || '') : '';
    const stderr = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr || '') : '';
    throw new Error(`arduino-cli compile failed for ${targetDef.id}:\n${stdout}\n${stderr}`);
  }

  const bootloaderSrc = findFirstExisting([
    path.join(outDir, `${sketchName}.ino.bootloader.bin`),
    path.join(buildDir, `${sketchName}.ino.bootloader.bin`),
  ]);
  const partitionsSrc = findFirstExisting([
    path.join(outDir, `${sketchName}.ino.partitions.bin`),
    path.join(buildDir, `${sketchName}.ino.partitions.bin`),
  ]);
  const bootApp0Src = findFirstExisting([
    path.join(outDir, 'boot_app0.bin'),
    path.join(buildDir, 'boot_app0.bin'),
    coreBootApp0Path,
  ]);
  const appSrc = findFirstExisting([
    path.join(outDir, `${sketchName}.ino.bin`),
    path.join(buildDir, `${sketchName}.ino.bin`),
  ]);

  if (!bootloaderSrc || !partitionsSrc || !bootApp0Src || !appSrc) {
    throw new Error(
      `Missing expected ESP32-S3 binary outputs for ${targetDef.id}: bootloader=${Boolean(bootloaderSrc)}, partitions=${Boolean(partitionsSrc)}, boot_app0=${Boolean(bootApp0Src)}, app=${Boolean(appSrc)}`,
    );
  }

  const rawParts = [
    { role: 'bootloader', offset: ESP32_S3_BOOTLOADER_OFFSET, src: bootloaderSrc },
    { role: 'partitions', offset: ESP32_S3_PARTITIONS_OFFSET, src: partitionsSrc },
    { role: 'boot_app0', offset: ESP32_S3_BOOT_APP0_OFFSET, src: bootApp0Src },
    { role: 'app', offset: ESP32_S3_APP_OFFSET, src: appSrc },
  ];

  const manifestParts = [];
  for (const part of rawParts) {
    const bytes = fs.readFileSync(part.src);
    if (bytes.byteLength === 0) {
      throw new Error(`Empty binary output for ${targetDef.id} part ${part.role}`);
    }
    const sha256 = sha256Hex(bytes);
    const shortHash = sha256.slice(0, 8);
    const fileName = `${targetDef.id}-v${version}-${shortHash}-${part.role}.bin`;
    const destPath = path.join(OUTPUT_FIRMWARE_DIR, fileName);
    fs.writeFileSync(destPath, bytes);
    manifestParts.push({
      offset: part.offset,
      url: `/firmware/${fileName}`,
      sha256,
      size: bytes.byteLength,
    });
  }

  return {
    id: targetDef.id,
    family: targetDef.family,
    usbVariant: targetDef.usbVariant,
    name: targetDef.name,
    description: targetDef.description,
    version,
    chip: 'ESP32-S3',
    flashMode: 'dio',
    flashSize: '4M',
    partitionScheme: 'huge_app',
    psram: 'disabled',
    parts: manifestParts,
  };
}

function main() {
  const { versionOverride } = parseCliArgs(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(PKG_JSON_PATH, 'utf8'));
  const version = versionOverride || pkg.version || '3.7.0';

  verifyPrerequisites();
  const coreBootApp0Path = locateEsp32BootApp0();

  fs.mkdirSync(OUTPUT_FIRMWARE_DIR, { recursive: true });
  for (const existing of fs.readdirSync(OUTPUT_FIRMWARE_DIR)) {
    if (existing.endsWith('.bin') || existing === 'manifest.json') {
      fs.unlinkSync(path.join(OUTPUT_FIRMWARE_DIR, existing));
    }
  }

  const rfSource = generateEsp32WirelessRfCode();
  const shieldSource = generateVirtualShieldArduinoCode();

  const targetsToBuild = [
    {
      id: 'esp32s3-rf-lab-uart',
      family: 'rf_lab',
      usbVariant: 'uart',
      sketchName: 'openserial_rf_lab',
      name: 'ESP32-S3 RF Lab (UART USB)',
      description: 'Scanner + BLE GATT + LAN iperf-mini + Runtime NVS Wi-Fi (CP210x / CH343 bridge)',
      fqbn: `esp32:esp32:esp32s3:${BASE_ESP32S3_OPTIONS},CDCOnBoot=default`,
      source: rfSource,
    },
    {
      id: 'esp32s3-rf-lab-native-usb',
      family: 'rf_lab',
      usbVariant: 'native_usb',
      sketchName: 'openserial_rf_lab',
      name: 'ESP32-S3 RF Lab (Native USB CDC)',
      description: 'Scanner + BLE GATT + LAN iperf-mini + Runtime NVS Wi-Fi (Hardware CDC / VID 0x303A)',
      fqbn: `esp32:esp32:esp32s3:${BASE_ESP32S3_OPTIONS},USBMode=hwcdc,CDCOnBoot=cdc`,
      source: rfSource,
    },
    {
      id: 'esp32s3-virtual-shield-uart',
      family: 'virtual_shield',
      usbVariant: 'uart',
      sketchName: 'openserial_virtual_shield',
      name: 'ESP32-S3 Virtual Shield (UART USB)',
      description: 'Closed-loop Virtual Shield LCD/7-Seg/LED/Servo HAL (CP210x / CH343 bridge)',
      fqbn: `esp32:esp32:esp32s3:${BASE_ESP32S3_OPTIONS},CDCOnBoot=default`,
      source: shieldSource,
    },
    {
      id: 'esp32s3-virtual-shield-native-usb',
      family: 'virtual_shield',
      usbVariant: 'native_usb',
      sketchName: 'openserial_virtual_shield',
      name: 'ESP32-S3 Virtual Shield (Native USB CDC)',
      description: 'Closed-loop Virtual Shield LCD/7-Seg/LED/Servo HAL (Hardware CDC / VID 0x303A)',
      fqbn: `esp32:esp32:esp32s3:${BASE_ESP32S3_OPTIONS},USBMode=hwcdc,CDCOnBoot=cdc`,
      source: shieldSource,
    },
  ];

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openserial-fw-'));
  try {
    const manifestTargets = [];
    for (const def of targetsToBuild) {
      const entry = compileAndPackageTarget({
        targetDef: def,
        sketchSource: def.source,
        version,
        tmpRoot,
        coreBootApp0Path,
      });
      manifestTargets.push(entry);
      const appPart = entry.parts[3];
      console.log(
        `[firmware:build] OK ${entry.id}: app=${(appPart.size / 1024).toFixed(1)} KiB sha256=${appPart.sha256.slice(0, 12)}...`,
      );
    }

    const rawManifest = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      targets: manifestTargets,
    };
    const validated = validateFirmwareManifest(rawManifest);
    if (!validated.ok) {
      throw new Error(`Generated manifest failed validation: ${validated.error}`);
    }

    const manifestPath = path.join(OUTPUT_FIRMWARE_DIR, 'manifest.json');
    fs.writeFileSync(manifestPath, `${JSON.stringify(validated.manifest, null, 2)}\n`, 'utf8');
    console.log(`[firmware:build] Wrote ${manifestTargets.length} targets to ${manifestPath}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main();
