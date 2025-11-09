export type UuidInput = string | Uint8Array | Uint32Array | ArrayBuffer;

export const zeroUuid = '00000000-0000-0000-0000-000000000000';

function normaliseUuidString(value: string): string {
  if (!value) {
    return zeroUuid;
  }

  const normalised = value.trim().toLowerCase();

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(normalised)) {
    return normalised;
  }

  if (/^[0-9a-f]{32}$/.test(normalised)) {
    return `${normalised.slice(0, 8)}-${normalised.slice(8, 12)}-${normalised.slice(
      12,
      16,
    )}-${normalised.slice(16, 20)}-${normalised.slice(20)}`;
  }

  throw new Error(`Invalid UUID string: ${value}`);
}

export function ensureUuid(value: UuidInput | null | undefined): string {
  if (value instanceof ArrayBuffer) {
    return ensureUuid(new Uint8Array(value));
  }

  if (value instanceof Uint8Array || value instanceof Uint32Array) {
    const buffer = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const hex = Array.from(buffer)
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    return normaliseUuidString(hex);
  }

  return normaliseUuidString(String(value ?? zeroUuid));
}

export const zero = getU32(zeroUuid);

export function uuid(value: UuidInput | null | undefined): string {
  return ensureUuid(value);
}

export function parse(value: UuidInput | null | undefined): string {
  return ensureUuid(value);
}

export function isUuid(value: unknown): boolean {
  try {
    ensureUuid(value as UuidInput);
    return true;
  } catch {
    return false;
  }
}

export function getU32(value: UuidInput | null | undefined): Uint32Array {
  if (value instanceof Uint32Array) {
    return value;
  }

  if (value instanceof ArrayBuffer) {
    return new Uint32Array(value);
  }

  if (value instanceof Uint8Array) {
    return new Uint32Array(value.buffer, value.byteOffset, 4);
  }

  const uuid = ensureUuid(value);
  const hex = uuid.replace(/-/g, '');
  const bytes = new Uint8Array(16);

  for (let index = 0; index < hex.length; index += 2) {
    bytes[index / 2] = parseInt(hex.slice(index, index + 2), 16);
  }

  const view = new DataView(bytes.buffer);
  const result = new Uint32Array(4);

  for (let index = 0; index < 4; index += 1) {
    result[index] = view.getUint32(index * 4, true);
  }

  return result;
}

export function fromUnsignedParts(a: number, b: number, c: number, d: number): string {
  const buffer = new ArrayBuffer(16);
  const view = new DataView(buffer);

  view.setUint32(0, a, true);
  view.setUint32(4, b, true);
  view.setUint32(8, c, true);
  view.setUint32(12, d, true);

  const bytes = new Uint8Array(buffer);
  const hex = Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

  return ensureUuid(hex);
}

