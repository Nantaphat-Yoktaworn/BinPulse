import type { DecodedBinPayload, LoRaMsgType } from './types.js';

export const A02YYUW_BLIND_ZONE_MM = 30; // 3 cm blind zone per DFRobot SEN0311 datasheet

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function distanceMmToFillPct(distanceMm: number, binHeightMm: number): number {
  const effectiveSpan = Math.max(100, binHeightMm - A02YYUW_BLIND_ZONE_MM);
  const rawPct = ((binHeightMm - distanceMm) / effectiveSpan) * 100;
  return clamp(Math.round(rawPct), 0, 100);
}

export function fillPctToDistanceMm(fillPct: number, binHeightMm: number): number {
  const clampedFill = clamp(fillPct, 0, 100);
  const effectiveSpan = Math.max(100, binHeightMm - A02YYUW_BLIND_ZONE_MM);
  const dist = binHeightMm - (clampedFill / 100) * effectiveSpan;
  return clamp(Math.round(dist), A02YYUW_BLIND_ZONE_MM, binHeightMm);
}

/**
 * Encodes sensor readings into our compact 10-byte LoRaWAN binary frame (FPort = 10):
 * Byte 0:     [7:4] msgType (0..3), [3:0] flags (bit0=lowBat, bit1=unstableEcho, bit2=highTemp, bit3=rapidDrop)
 * Byte 1:     fill_pct (uint8, 0..100)
 * Bytes 2..3: distance_mm (uint16 BE)
 * Bytes 4..5: temp_c_x10 (int16 BE)
 * Bytes 6..7: vbat_mv (uint16 BE)
 * Bytes 8..9: echo_spread_mm (uint16 BE)
 */
export function encodeBinPayloadBytes(payload: DecodedBinPayload): Uint8Array {
  const buf = new ArrayBuffer(10);
  const view = new DataView(buf);

  let flagsNibble = 0;
  if (payload.flags.lowBattery) flagsNibble |= 0x01;
  if (payload.flags.unstableEcho) flagsNibble |= 0x02;
  if (payload.flags.highTemp) flagsNibble |= 0x04;
  if (payload.flags.rapidDrop) flagsNibble |= 0x08;

  const header = ((payload.msgType & 0x0f) << 4) | (flagsNibble & 0x0f);
  view.setUint8(0, header);
  view.setUint8(1, clamp(Math.round(payload.fillPct), 0, 100));
  view.setUint16(2, clamp(Math.round(payload.distanceMm), 0, 65535), false);
  view.setInt16(4, clamp(Math.round(payload.tempC * 10), -400, 1250), false);
  view.setUint16(6, clamp(Math.round(payload.vbatMv), 0, 65535), false);
  view.setUint16(8, clamp(Math.round(payload.echoSpreadMm), 0, 65535), false);

  return new Uint8Array(buf);
}

export function decodeBinPayloadBytes(bytes: Uint8Array): DecodedBinPayload {
  if (bytes.byteLength < 10) {
    throw new Error(`Invalid BinPulse LoRaWAN payload length: expected 10 bytes, got ${bytes.byteLength}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = view.getUint8(0);
  const msgType = ((header >> 4) & 0x03) as LoRaMsgType;
  const flagsNibble = header & 0x0f;

  return {
    msgType,
    flags: {
      lowBattery: (flagsNibble & 0x01) !== 0,
      unstableEcho: (flagsNibble & 0x02) !== 0,
      highTemp: (flagsNibble & 0x04) !== 0,
      rapidDrop: (flagsNibble & 0x08) !== 0,
    },
    fillPct: view.getUint8(1),
    distanceMm: view.getUint16(2, false),
    tempC: Number((view.getInt16(4, false) / 10).toFixed(1)),
    vbatMv: view.getUint16(6, false),
    echoSpreadMm: view.getUint16(8, false),
  };
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) {
    throw new Error('Hex string must have even length');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function randomHex(charCount: number): string {
  const digits = '0123456789ABCDEF';
  let out = '';
  for (let i = 0; i < charCount; i++) {
    out += digits[Math.floor(Math.random() * 16)];
  }
  return out;
}

/**
 * Generates an authentic RAKwireless IEEE OUI-prefixed 64-bit EUI (AC1F09FFFE + 6 hex)
 */
export function generateRakDevEui(prefixByte = '08'): string {
  return `AC1F09FFFE${prefixByte}${randomHex(4)}`;
}

export function generateRakGatewayEui(): string {
  return `AC1F09FFFE90${randomHex(4)}`;
}

export function generateLoRaAppKey(): string {
  return randomHex(32);
}

export const DEFAULT_AS923_JOIN_EUI = 'AC1F09FFFEC45200';
export const AS923_THAILAND_CHANNELS_HZ = [
  923200000,
  923400000,
  922000000,
  922200000,
  922400000,
  922600000,
  922800000,
  923000000,
];
