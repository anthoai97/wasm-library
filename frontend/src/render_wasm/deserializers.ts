import { vec2 } from './common/data';
import { createMatrix } from './common/geom/matrix';
import { createPoint } from './common/geom/point';
import { fromUnsignedParts } from './uuid';

export function readModifierEntry(
  heapu32: Uint32Array,
  heapf32: Float32Array,
  offset: number,
) {
  const id = fromUnsignedParts(
    heapu32[offset + 0],
    heapu32[offset + 1],
    heapu32[offset + 2],
    heapu32[offset + 3],
  );

  const matrix = createMatrix(
    heapf32[offset + 4],
    heapf32[offset + 5],
    heapf32[offset + 6],
    heapf32[offset + 7],
    heapf32[offset + 8],
    heapf32[offset + 9],
  );

  return vec2(id, matrix);
}

export function readSelectionRect(heapf32: Float32Array, offset: number) {
  return {
    width: heapf32[offset + 0],
    height: heapf32[offset + 1],
    center: createPoint(heapf32[offset + 2], heapf32[offset + 3]),
    transform: createMatrix(
      heapf32[offset + 4],
      heapf32[offset + 5],
      heapf32[offset + 6],
      heapf32[offset + 7],
      heapf32[offset + 8],
      heapf32[offset + 9],
    ),
  };
}

