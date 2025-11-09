export function nilv<T>(value: T | null | undefined, fallback: T): T {
  return value ?? fallback;
}

export function nameOf(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number') {
    return String(value);
  }

  if (value && typeof value === 'object' && 'name' in value && typeof (value as any).name === 'string') {
    return (value as any).name as string;
  }

  return String(value ?? '');
}

export function indexBy<T, K extends string | number>(
  keySelector: (item: T) => K,
  items: Iterable<T>,
): Record<K, T> {
  const result = {} as Record<K, T>;

  for (const item of items) {
    const key = keySelector(item);
    result[key] = item;
  }

  return result;
}

export function vec2<A, B>(first: A, second: B): [A, B] {
  return [first, second];
}

export function seek<T>(
  predicate: (entry: T) => boolean,
  entries: Iterable<T>,
): T | undefined {
  for (const entry of entries) {
    if (predicate(entry)) {
      return entry;
    }
  }

  return undefined;
}

export function hash(value: unknown): number {
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  let hashValue = 0;

  if (!str) {
    return hashValue;
  }

  for (let index = 0; index < str.length; index += 1) {
    hashValue = (hashValue << 5) - hashValue + str.charCodeAt(index);
    hashValue |= 0;
  }

  return hashValue;
}

