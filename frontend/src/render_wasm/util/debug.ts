const runtimeFlags = new Set<string>();

export function set(flag: string, enabled: boolean): void {
  if (enabled) {
    runtimeFlags.add(flag);
  } else {
    runtimeFlags.delete(flag);
  }
}

export function enabled(flag: string): boolean {
  if (runtimeFlags.has(flag)) {
    return true;
  }

  if (typeof window === 'undefined') {
    return false;
  }

  const flagValue = window.localStorage?.getItem(`debug:${flag}`);
  return flagValue === 'true' || flagValue === '1';
}

