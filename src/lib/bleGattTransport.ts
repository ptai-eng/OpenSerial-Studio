export interface WebBluetoothCharacteristicLike extends EventTarget {
  value?: DataView | null;
  properties?: {
    write?: boolean;
    writeWithoutResponse?: boolean;
    notify?: boolean;
  };
  startNotifications(): Promise<WebBluetoothCharacteristicLike>;
  stopNotifications(): Promise<WebBluetoothCharacteristicLike>;
  writeValueWithResponse?: (value: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue?: (value: BufferSource) => Promise<void>;
}

export interface WebBluetoothServiceLike {
  getCharacteristic(uuid: string): Promise<WebBluetoothCharacteristicLike>;
}

export interface WebBluetoothGattServerLike {
  connected: boolean;
  connect(): Promise<WebBluetoothGattServerLike>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<WebBluetoothServiceLike>;
}

export interface WebBluetoothDeviceLike extends EventTarget {
  id: string;
  name?: string;
  gatt?: WebBluetoothGattServerLike;
}

export interface WebBluetoothApiLike {
  requestDevice(options: {
    filters: Array<{ services?: string[]; namePrefix?: string }>;
    optionalServices?: string[];
  }): Promise<WebBluetoothDeviceLike>;
}

export function getWebBluetoothApi(
  nav?: { bluetooth?: unknown } | null,
): WebBluetoothApiLike | null {
  const candidate =
    nav === undefined
      ? typeof navigator !== 'undefined'
        ? (navigator as { bluetooth?: unknown })
        : null
      : nav;
  if (!candidate || typeof candidate !== 'object') return null;
  const bluetooth = candidate.bluetooth;
  if (
    !bluetooth ||
    typeof bluetooth !== 'object' ||
    typeof (bluetooth as { requestDevice?: unknown }).requestDevice !== 'function'
  ) {
    return null;
  }
  return bluetooth as WebBluetoothApiLike;
}

export async function writeGattCharacteristic(
  characteristic: WebBluetoothCharacteristicLike,
  payload: Uint8Array,
  preferWithoutResponse = true,
): Promise<void> {
  const buf = new Uint8Array(payload).buffer;

  if (
    preferWithoutResponse &&
    typeof characteristic.writeValueWithoutResponse === 'function' &&
    characteristic.properties?.writeWithoutResponse !== false
  ) {
    await characteristic.writeValueWithoutResponse(buf);
    return;
  }
  if (typeof characteristic.writeValueWithResponse === 'function') {
    await characteristic.writeValueWithResponse(buf);
    return;
  }
  if (typeof characteristic.writeValue === 'function') {
    await characteristic.writeValue(buf);
    return;
  }
  throw new Error('GATT characteristic does not support writes');
}
