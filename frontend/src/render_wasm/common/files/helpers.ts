export function isTextShape(shape: { type?: string } | null | undefined): boolean {
  return (shape?.type ?? '') === 'text';
}

