import { writeUuid } from '../mem';
import { zero } from '../uuid';
import type { UuidInput } from '../uuid';

export const MAX_GRADIENT_STOPS = 16;
export const MAX_FILLS = 8;

const GRADIENT_STOP_U8_SIZE = 8;
const GRADIENT_U8_SIZE = 156;
const SOLID_U8_SIZE = 4;
const IMAGE_U8_SIZE = 36;

export const METADATA_U8_SIZE = 36;
export const FILL_U8_SIZE = 4 + Math.max(GRADIENT_U8_SIZE, IMAGE_U8_SIZE, SOLID_U8_SIZE);

type GradientStop = {
  color: string;
  opacity?: number;
  offset: number;
};

type Gradient = {
  type?: 'linear' | 'radial';
  startX?: number;
  startY?: number;
  endX?: number;
  endY?: number;
  width?: number;
  stops?: GradientStop[];
};

type ImageFill = {
  id?: UuidInput;
  width?: number;
  height?: number;
  keepAspectRatio?: boolean;
};

function hexToRgb(hex: string): number {
  const normalized = hex.startsWith('#') ? hex.slice(1) : hex;
  return parseInt(normalized, 16) & 0x00ffffff;
}

function rgbaToUint32(rgb: number, alpha: number): number {
  const clamped = Math.max(0, Math.min(1, alpha ?? 1));
  const alphaByte = (clamped * 0xff) & 0xff;
  return ((alphaByte << 24) | rgb) >>> 0;
}

export function writeSolidFill(
  offset: number,
  view: DataView,
  opacity: number,
  color: string,
): number {
  const rgb = hexToRgb(color);
  const argb = rgbaToUint32(rgb, opacity);

  view.setUint8(offset + 0, 0x00);
  view.setUint32(offset + 4, argb, true);

  return offset + FILL_U8_SIZE;
}

function writeGradientStop(offset: number, view: DataView, stop: GradientStop): number {
  const rgb = hexToRgb(stop.color);
  const argb = rgbaToUint32(rgb, stop.opacity ?? 1);
  view.setUint32(offset + 0, argb, true);
  view.setFloat32(offset + 4, stop.offset ?? 0, true);
  return offset + GRADIENT_STOP_U8_SIZE;
}

export function writeGradientFill(
  offset: number,
  view: DataView,
  opacity: number,
  gradient: Gradient,
): number {
  const stops = (gradient.stops ?? []).slice(0, MAX_GRADIENT_STOPS);

  const type = gradient.type === 'radial' ? 0x02 : 0x01;
  const startX = gradient.startX ?? 0;
  const startY = gradient.startY ?? 0;
  const endX = gradient.endX ?? 0;
  const endY = gradient.endY ?? 0;
  const width = gradient.width ?? 0;

  view.setUint8(offset + 0, type);
  view.setFloat32(offset + 4, startX, true);
  view.setFloat32(offset + 8, startY, true);
  view.setFloat32(offset + 12, endX, true);
  view.setFloat32(offset + 16, endY, true);
  view.setUint8(offset + 20, Math.floor((opacity ?? 1) * 0xff) & 0xff);
  view.setFloat32(offset + 24, width, true);
  view.setUint8(offset + 28, stops.length);

  let current = offset + 32;
  for (const stop of stops) {
    current = writeGradientStop(current, view, stop);
  }

  return offset + FILL_U8_SIZE;
}

export function writeImageFill(
  offset: number,
  view: DataView,
  opacity: number,
  image: ImageFill,
): number {
  const alpha = Math.floor((opacity ?? 1) * 0xff) & 0xff;
  const keepRatio = image.keepAspectRatio ? 0x01 : 0x00;

  let cursor = offset;
  view.setUint8(cursor + 0, 0x03);
  cursor = writeUuid(cursor + 4, view, image.id ?? zero);
  view.setUint8(cursor + 0, alpha);
  view.setUint8(cursor + 1, keepRatio);
  view.setUint16(cursor + 2, 0, true);
  view.setInt32(cursor + 4, image.width ?? 0, true);
  view.setInt32(cursor + 8, image.height ?? 0, true);

  return offset + FILL_U8_SIZE;
}

