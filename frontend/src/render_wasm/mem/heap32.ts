import type { UuidInput } from '../uuid';
import { getU32 } from '../uuid';

interface MatrixLike {
  a?: number;
  b?: number;
  c?: number;
  d?: number;
  e?: number;
  f?: number;
}

export function writeU32(offset: number, heap: Uint32Array, value: number): number {
  heap[offset] = value;
  return offset + 1;
}

export function writeF32(offset: number, heap: Float32Array, value: number): number {
  heap[offset] = value;
  return offset + 1;
}

export function writeUuid(offset: number, heap: Uint32Array, id: UuidInput): number {
  const buffer = getU32(id);
  heap.set(buffer, offset);
  return offset + 4;
}

export function writeMatrix(offset: number, heap: Float32Array, matrix: MatrixLike): number {
  const { a = 0, b = 0, c = 0, d = 0, e = 0, f = 0 } = matrix ?? {};

  heap[offset + 0] = a;
  heap[offset + 1] = b;
  heap[offset + 2] = c;
  heap[offset + 3] = d;
  heap[offset + 4] = e;
  heap[offset + 5] = f;

  return offset + 6;
}

