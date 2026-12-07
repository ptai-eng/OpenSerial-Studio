/**
 * Pure Intel HEX (IHEX32) parser, validator, encoder, and AVR flash page packer.
 *
 * Strictly zero React/DOM/Node imports so browser bundles and `node --test`
 * execute identically with bounded memory and deterministic error reporting.
 */

export const INTEL_HEX_MAX_TEXT_BYTES = 2 * 1024 * 1024;
export const INTEL_HEX_DEFAULT_MAX_FLASH_BYTES = 262_144; // 256 KiB (ATmega2560)

export interface IntelHexSegment {
  address: number;
  data: Uint8Array;
}

export interface ParsedIntelHex {
  segments: IntelHexSegment[];
  totalBytes: number;
  minAddress: number;
  maxAddressExclusive: number;
  recordCount: number;
  startSegmentAddress?: number;
  startLinearAddress?: number;
}

export type IntelHexParseResult =
  | { ok: true; image: ParsedIntelHex }
  | { ok: false; error: string; line?: number };

export interface AvrFlashPage {
  address: number;
  data: Uint8Array;
}

const HEX_LINE_REGEX = /^:[0-9a-fA-F]+$/;

function parseHexByte(str: string, offset: number): number {
  return Number.parseInt(str.slice(offset, offset + 2), 16);
}

/**
 * Parses an IHEX8 / IHEX16 / IHEX32 ASCII document into address-tagged byte segments.
 * Validates record syntax, two's-complement 8-bit checksums, EOF presence, and
 * flash-size upper bounds.
 */
export function parseIntelHex(
  rawText: string,
  options: { maxFlashBytes?: number } = {},
): IntelHexParseResult {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return { ok: false, error: 'Intel HEX input is empty.' };
  }
  if (rawText.length > INTEL_HEX_MAX_TEXT_BYTES) {
    return {
      ok: false,
      error: `Intel HEX file exceeds ${INTEL_HEX_MAX_TEXT_BYTES} byte safety limit.`,
    };
  }

  const maxFlashBytes = Math.max(
    1,
    Math.floor(options.maxFlashBytes ?? INTEL_HEX_DEFAULT_MAX_FLASH_BYTES),
  );

  // Strip optional UTF-8 BOM
  const cleanText = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const lines = cleanText.split(/\r?\n/);

  const segments: IntelHexSegment[] = [];
  let baseAddress = 0;
  let totalBytes = 0;
  let minAddress = Number.POSITIVE_INFINITY;
  let maxAddressExclusive = 0;
  let recordCount = 0;
  let sawEof = false;
  let startSegmentAddress: number | undefined;
  let startLinearAddress: number | undefined;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i].trim();
    if (!line) continue;

    if (sawEof) {
      return {
        ok: false,
        line: lineNum,
        error: `Unexpected data after Intel HEX EOF record at line ${lineNum}.`,
      };
    }

    if (!HEX_LINE_REGEX.test(line) || line.length < 11 || (line.length - 1) % 2 !== 0) {
      return {
        ok: false,
        line: lineNum,
        error: `Malformed Intel HEX record syntax at line ${lineNum}.`,
      };
    }

    const byteCount = parseHexByte(line, 1);
    const expectedLineLen = 1 + (4 + byteCount + 1) * 2;
    if (line.length !== expectedLineLen) {
      return {
        ok: false,
        line: lineNum,
        error: `Intel HEX length mismatch at line ${lineNum}: declared ${byteCount} data bytes, got ${(line.length - 11) / 2}.`,
      };
    }

    const addrHi = parseHexByte(line, 3);
    const addrLo = parseHexByte(line, 5);
    const addr16 = ((addrHi << 8) | addrLo) >>> 0;
    const recordType = parseHexByte(line, 7);

    let sum = (byteCount + addrHi + addrLo + recordType) & 0xff;
    const data = new Uint8Array(byteCount);
    for (let b = 0; b < byteCount; b++) {
      const val = parseHexByte(line, 9 + b * 2);
      data[b] = val;
      sum = (sum + val) & 0xff;
    }
    const checksum = parseHexByte(line, 9 + byteCount * 2);
    if (((sum + checksum) & 0xff) !== 0) {
      const expectedCsum = (256 - sum) & 0xff;
      return {
        ok: false,
        line: lineNum,
        error: `Intel HEX checksum mismatch at line ${lineNum}: got 0x${checksum.toString(16).padStart(2, '0')}, expected 0x${expectedCsum.toString(16).padStart(2, '0')}.`,
      };
    }

    recordCount++;

    switch (recordType) {
      case 0x00: {
        if (byteCount === 0) break;
        const absAddr = baseAddress + addr16;
        const endAddr = absAddr + byteCount;
        if (absAddr < 0 || endAddr > maxFlashBytes) {
          return {
            ok: false,
            line: lineNum,
            error: `Intel HEX address range 0x${absAddr.toString(16)}..0x${endAddr.toString(16)} exceeds flash limit (${maxFlashBytes} B) at line ${lineNum}.`,
          };
        }
        segments.push({ address: absAddr, data });
        totalBytes += byteCount;
        if (absAddr < minAddress) minAddress = absAddr;
        if (endAddr > maxAddressExclusive) maxAddressExclusive = endAddr;
        break;
      }

      case 0x01: {
        if (byteCount !== 0) {
          return {
            ok: false,
            line: lineNum,
            error: `Intel HEX EOF record must have 0 data bytes at line ${lineNum}.`,
          };
        }
        sawEof = true;
        break;
      }

      case 0x02: {
        if (byteCount !== 2 || addr16 !== 0) {
          return {
            ok: false,
            line: lineNum,
            error: `Invalid Extended Segment Address (02) record at line ${lineNum}.`,
          };
        }
        baseAddress = (((data[0] << 8) | data[1]) << 4) >>> 0;
        break;
      }

      case 0x03: {
        if (byteCount !== 4) {
          return {
            ok: false,
            line: lineNum,
            error: `Invalid Start Segment Address (03) record at line ${lineNum}.`,
          };
        }
        startSegmentAddress =
          (((data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]) >>> 0);
        break;
      }

      case 0x04: {
        if (byteCount !== 2 || addr16 !== 0) {
          return {
            ok: false,
            line: lineNum,
            error: `Invalid Extended Linear Address (04) record at line ${lineNum}.`,
          };
        }
        baseAddress = (((data[0] << 8) | data[1]) << 16) >>> 0;
        break;
      }

      case 0x05: {
        if (byteCount !== 4) {
          return {
            ok: false,
            line: lineNum,
            error: `Invalid Start Linear Address (05) record at line ${lineNum}.`,
          };
        }
        startLinearAddress =
          (((data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]) >>> 0);
        break;
      }

      default:
        return {
          ok: false,
          line: lineNum,
          error: `Unsupported Intel HEX record type 0x${recordType.toString(16).padStart(2, '0')} at line ${lineNum}.`,
        };
    }
  }

  if (!sawEof) {
    return { ok: false, error: 'Intel HEX file is missing required EOF record (:00000001FF).' };
  }
  if (totalBytes === 0) {
    return { ok: false, error: 'Intel HEX file contains no programmable flash data bytes.' };
  }

  return {
    ok: true,
    image: {
      segments,
      totalBytes,
      minAddress,
      maxAddressExclusive,
      recordCount,
      ...(startSegmentAddress !== undefined ? { startSegmentAddress } : {}),
      ...(startLinearAddress !== undefined ? { startLinearAddress } : {}),
    },
  };
}

/**
 * Packs parsed Intel HEX segments into `pageSize`-aligned AVR flash pages padded with `0xFF`
 * (the erased state of AVR NOR flash), sorted by ascending byte address.
 */
export function packIntelHexToPages(image: ParsedIntelHex, pageSize: number): AvrFlashPage[] {
  if (!Number.isInteger(pageSize) || pageSize < 16 || (pageSize & (pageSize - 1)) !== 0) {
    throw new Error(`Invalid AVR flash page size: ${pageSize} (expected power of two >= 16).`);
  }

  const pageMap = new Map<number, Uint8Array>();

  for (const seg of image.segments) {
    for (let i = 0; i < seg.data.byteLength; i++) {
      const addr = seg.address + i;
      const pageAddr = Math.floor(addr / pageSize) * pageSize;
      const offset = addr - pageAddr;
      let page = pageMap.get(pageAddr);
      if (!page) {
        page = new Uint8Array(pageSize);
        page.fill(0xff);
        pageMap.set(pageAddr, page);
      }
      page[offset] = seg.data[i];
    }
  }

  return Array.from(pageMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([address, data]) => ({ address, data }));
}

function formatRecord(addr16: number, type: number, data: Uint8Array): string {
  const len = data.byteLength;
  const hi = (addr16 >>> 8) & 0xff;
  const lo = addr16 & 0xff;
  let sum = (len + hi + lo + type) & 0xff;
  let hex = `:${len.toString(16).padStart(2, '0')}${hi.toString(16).padStart(2, '0')}${lo.toString(16).padStart(2, '0')}${type.toString(16).padStart(2, '0')}`;
  for (let i = 0; i < len; i++) {
    sum = (sum + data[i]) & 0xff;
    hex += data[i].toString(16).padStart(2, '0');
  }
  const csum = (256 - sum) & 0xff;
  return `${hex}${csum.toString(16).padStart(2, '0')}`.toUpperCase();
}

/**
 * Encodes address-tagged byte segments into canonical IHEX32 ASCII text (emitting 04 ELA records
 * whenever crossing a 64 KiB boundary).
 */
export function encodeIntelHex(segments: IntelHexSegment[], bytesPerLine = 16): string {
  const lineWidth = Math.max(1, Math.min(255, Math.floor(bytesPerLine)));
  const lines: string[] = [];
  let currentUpper = 0;

  for (const seg of segments) {
    let pos = 0;
    while (pos < seg.data.byteLength) {
      const absAddr = seg.address + pos;
      const upper = (absAddr >>> 16) & 0xffff;
      if (upper !== currentUpper) {
        currentUpper = upper;
        lines.push(formatRecord(0, 0x04, new Uint8Array([(upper >>> 8) & 0xff, upper & 0xff])));
      }
      const lower = absAddr & 0xffff;
      const maxTo64k = 0x10000 - lower;
      const take = Math.min(lineWidth, seg.data.byteLength - pos, maxTo64k);
      lines.push(formatRecord(lower, 0x00, seg.data.subarray(pos, pos + take)));
      pos += take;
    }
  }

  lines.push(':00000001FF');
  return `${lines.join('\n')}\n`;
}
