import { ensureUuid, zeroUuid } from '../uuid';
import { FILL_U8_SIZE, MAX_FILLS, writeSolidFill, writeGradientFill, writeImageFill } from './fills_impl';

export type SolidFill = {
  fillColor: string;
  fillOpacity?: number;
};

export type GradientStop = {
  color: string;
  opacity?: number;
  offset: number;
};

export type GradientFill = {
  fillColorGradient: {
    type?: 'linear' | 'radial';
    startX?: number;
    startY?: number;
    endX?: number;
    endY?: number;
    width?: number;
    stops?: GradientStop[];
  };
  fillOpacity?: number;
};

export type ImageFill = {
  fillImage: {
    id: string;
    width?: number;
    height?: number;
    keepAspectRatio?: boolean;
  };
  fillOpacity?: number;
};

export type Fill = SolidFill | GradientFill | ImageFill;

export interface BinaryFills {
  fills: Fill[];
  byteSize: number;
  writeTo(heap: Uint32Array, offset: number): void;
  getImageIds(): string[];
}

function normalizeFill(fill: Fill): Fill {
  const raw = fill as any;

  if ('fillColor' in raw || 'fill-color' in raw) {
    return {
      fillColor: raw.fillColor ?? raw['fill-color'],
      fillOpacity: raw.fillOpacity ?? raw['fill-opacity'],
    };
  }

  if ('fillColorGradient' in raw || 'fill-color-gradient' in raw) {
    const gradient = raw.fillColorGradient ?? raw['fill-color-gradient'] ?? {};
    const rawStops = Array.isArray(gradient.stops) ? gradient.stops : [];
    const stops: GradientStop[] = rawStops.map((stop: any) => ({
      color: stop?.color ?? stop?.['color'] ?? '#000000',
      opacity: stop?.opacity ?? stop?.['opacity'] ?? 1,
      offset: stop?.offset ?? stop?.['offset'] ?? 0,
    }));

    return {
      fillColorGradient: {
        type: gradient.type ?? 'linear',
        startX: gradient.startX ?? gradient['start-x'] ?? 0,
        startY: gradient.startY ?? gradient['start-y'] ?? 0,
        endX: gradient.endX ?? gradient['end-x'] ?? 0,
        endY: gradient.endY ?? gradient['end-y'] ?? 0,
        width: gradient.width ?? 0,
        stops,
      },
      fillOpacity: raw.fillOpacity ?? raw['fill-opacity'],
    };
  }

  if ('fillImage' in raw || 'fill-image' in raw) {
    const image = raw.fillImage ?? raw['fill-image'] ?? {};
    return {
      fillImage: {
        id: ensureUuid(image.id ?? zeroUuid),
        width: image.width ?? 0,
        height: image.height ?? 0,
        keepAspectRatio: Boolean(image.keepAspectRatio ?? image['keep-aspect-ratio']),
      },
      fillOpacity: raw.fillOpacity ?? raw['fill-opacity'],
    };
  }

  throw new Error('Fill must contain one of fillColor, fillColorGradient, or fillImage.');
}

function createBinaryFills(fills: Fill[]): BinaryFills {
  const normalized = fills
    .filter(Boolean)
    .map((fill) => normalizeFill(fill))
    .slice(0, MAX_FILLS);

  const byteSize = 4 + normalized.length * FILL_U8_SIZE;

  return {
    fills: normalized,
    byteSize,
    writeTo(heap: Uint32Array, offset: number) {
      const buffer = new ArrayBuffer(byteSize);
      const view = new DataView(buffer);

      view.setUint32(0, normalized.length, true);

      let cursor = 4;
      for (const fill of normalized) {
        if ('fillColor' in fill) {
          cursor = writeSolidFill(cursor, view, fill.fillOpacity ?? 1, fill.fillColor);
        } else if ('fillColorGradient' in fill) {
          cursor = writeGradientFill(cursor, view, fill.fillOpacity ?? 1, {
            type: fill.fillColorGradient.type ?? 'linear',
            startX: fill.fillColorGradient.startX ?? 0,
            startY: fill.fillColorGradient.startY ?? 0,
            endX: fill.fillColorGradient.endX ?? 0,
            endY: fill.fillColorGradient.endY ?? 0,
            width: fill.fillColorGradient.width ?? 0,
            stops: fill.fillColorGradient.stops ?? [],
          });
        } else if ('fillImage' in fill) {
          cursor = writeImageFill(cursor, view, fill.fillOpacity ?? 1, {
            id: fill.fillImage.id,
            width: fill.fillImage.width ?? 0,
            height: fill.fillImage.height ?? 0,
            keepAspectRatio: fill.fillImage.keepAspectRatio ?? false,
          });
        }
      }

      const u32 = new Uint32Array(buffer);
      heap.set(u32, offset);
    },
    getImageIds() {
      return normalized
        .filter((fill): fill is ImageFill => 'fillImage' in fill)
        .map((fill) => fill.fillImage.id)
        .filter(Boolean);
    },
  };
}

export function coerce(input: Fill[] | BinaryFills | null | undefined): BinaryFills {
  if (!input) {
    return createBinaryFills([]);
  }

  if (typeof (input as BinaryFills).writeTo === 'function') {
    return input as BinaryFills;
  }

  if (Array.isArray(input)) {
    return createBinaryFills(input);
  }

  throw new Error('Unsupported fills input.');
}

export function getByteSize(binaryFills: BinaryFills): number {
  return binaryFills.byteSize;
}

export function writeTo(binaryFills: BinaryFills, heap: Uint32Array, offset: number): void {
  binaryFills.writeTo(heap, offset);
}

export function getImageIds(binaryFills: BinaryFills): string[] {
  return binaryFills.getImageIds();
}

