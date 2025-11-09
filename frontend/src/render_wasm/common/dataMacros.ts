export function getProp<TValue = unknown>(
  source: Record<string, TValue> | null | undefined,
  key: string,
  fallback?: TValue,
): TValue | undefined {
  if (source == null) {
    return fallback;
  }

  return (key in source ? (source as Record<string, TValue>)[key] : fallback) as TValue | undefined;
}

export function str(...parts: unknown[]): string {
  return parts
    .filter((part) => part !== null && part !== undefined)
    .map((part) => String(part))
    .join('');
}

