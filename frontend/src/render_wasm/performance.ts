type MemorySnapshot = {
  used: number;
  total: number;
};

type MeasurementDetail = Record<string, unknown>;

function getPerformanceMemory(): MemorySnapshot {
  if (typeof performance === 'undefined' || !(performance as any).memory) {
    return { used: -1, total: -1 };
  }

  const memory = (performance as any).memory as { usedJSHeapSize: number; totalJSHeapSize: number };
  return { used: memory.usedJSHeapSize, total: memory.totalJSHeapSize };
}

export function enabled(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }

  const flag = window.localStorage?.getItem('wasm:profile');
  return flag === 'true' || flag === '1';
}

export function memoryMeasure(): () => {
  begin: MemorySnapshot;
  end: MemorySnapshot;
  delta: MemorySnapshot;
} {
  const beginMemory = getPerformanceMemory();

  return () => {
    const endMemory = getPerformanceMemory();

    return {
      begin: beginMemory,
      end: endMemory,
      delta: {
        used: endMemory.used - beginMemory.used,
        total: endMemory.total - beginMemory.total,
      },
    };
  };
}

export function beginMeasure(measureName: string): void {
  if (!enabled()) {
    return;
  }

  performance.mark(`${measureName}::begin`);
}

export function endMeasure(measureName: string, detail?: MeasurementDetail): void {
  if (!enabled()) {
    return;
  }

  const beginName = `${measureName}::begin`;
  const endName = `${measureName}::end`;

  performance.mark(endName);
  performance.measure(measureName, {
    start: beginName,
    end: endName,
    detail,
  });
}

export function withMeasure<TResult>(
  measureName: string,
  detail: MeasurementDetail,
  fn: () => TResult,
): TResult {
  if (!enabled()) {
    return fn();
  }

  beginMeasure(measureName);
  const result = fn();
  endMeasure(measureName, detail);
  return result;
}

