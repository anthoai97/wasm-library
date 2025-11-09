import { floor } from '../../render_wasm/common/math';

export function hexToU32argb(hex: string, opacity: number = 1): number {
  if (!hex || !/^#?[0-9a-fA-F]{6}$/.test(hex)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }

  const normalised = hex.startsWith('#') ? hex.slice(1) : hex;
  const rgb = parseInt(normalised, 16);
  const alpha = floor((opacity ?? 1) * 0xff) & 0xff;

  return ((alpha << 24) | rgb) >>> 0;
}

