import { call } from './helpers';
import { internalModule } from './wasm';
import { uuidToU8 } from './serializers';
import type { UuidInput } from './uuid';

export function toOffset32(value: number): number {
  return value >> 2;
}

export function getAllocSize(collection: { length: number }, itemSize: number): number {
  if (collection == null || typeof collection.length !== 'number') {
    throw new Error('`collection` must define a numeric `length` property.');
  }

  return collection.length * itemSize;
}

export function alloc(size: number): number {
  if (size === 0) {
    console.trace('Tried to allocate 0 bytes');
  }

  return call<number>(internalModule, '_alloc_bytes', size);
}

export function allocToOffset32(size: number): number {
  const offset = alloc(size);
  return toOffset32(offset);
}

export function getHeapU8(): Uint8Array {
  return (internalModule as { HEAPU8: Uint8Array }).HEAPU8;
}

export function getHeapU32(): Uint32Array {
  return (internalModule as { HEAPU32: Uint32Array }).HEAPU32;
}

export function getHeapI32(): Int32Array {
  return (internalModule as { HEAP32: Int32Array }).HEAP32;
}

export function getHeapF32(): Float32Array {
  return (internalModule as { HEAPF32: Float32Array }).HEAPF32;
}

export function free(): void {
  call(internalModule, '_free_bytes');
}

export function slice<T extends ArrayBufferView>(
  heap: T,
  offset: number,
  size: number,
): T {
  return heap.slice(offset, offset + size) as T;
}

export function getDataView(): DataView {
  const heap = getHeapU8();
  return new DataView(heap.buffer);
}

export function writeU8(offset: number, dataView: DataView, value: number): number {
  dataView.setUint8(offset, value);
  return offset + 1;
}

export function writeF32(offset: number, dataView: DataView, value: number): number {
  dataView.setFloat32(offset, value, true);
  return offset + 4;
}

export function writeI32(offset: number, dataView: DataView, value: number): number {
  dataView.setInt32(offset, value, true);
  return offset + 4;
}

export function writeU32(offset: number, dataView: DataView, value: number): number {
  dataView.setUint32(offset, value, true);
  return offset + 4;
}

export function writeBool(offset: number, dataView: DataView, value: boolean): number {
  dataView.setUint8(offset, value ? 1 : 0);
  return offset + 1;
}

export function writeUuid(offset: number, dataView: DataView, value: UuidInput): number {
  const buffer = uuidToU8(value);

  for (let index = 0; index < buffer.length; index += 1) {
    dataView.setUint8(offset + index, buffer[index]);
  }

  return offset + buffer.length;
}

export function writeBuffer(
  offset: number,
  target: Uint8Array,
  value: ArrayBuffer | Uint8Array,
): number {
  const view = value instanceof Uint8Array ? value : new Uint8Array(value);
  target.set(view, offset);
  return offset + view.byteLength;
}

export function assertWritten(finalOffset: number, previousOffset: number, expected: number): number {
  const written = finalOffset - previousOffset;

  if (written !== expected) {
    throw new Error(`Expected to write ${expected} bytes but wrote ${written}.`);
  }

  return finalOffset;
}

export function size(buffer: ArrayBufferView): number {
  return buffer.byteLength;
}

