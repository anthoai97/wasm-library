import { nilv, nameOf, vec2 } from './common/data';
import { str as concat } from './common/dataMacros';
import { getU32, zero, zeroUuid, ensureUuid } from './uuid';
import { serializers as wasmSerializers } from './wasm';

function getSerializerMap(namespace: string): Record<string, number> {
  return (wasmSerializers[namespace] ?? {}) as Record<string, number>;
}

function translate(namespace: string, value: unknown, defaultKey: string): number {
  const values = getSerializerMap(namespace);
  const defaultValue = values[defaultKey];

  if (defaultValue === undefined) {
    throw new Error(`Missing default value for serializer namespace ${namespace}.`);
  }

  return nilv(values[nameOf(value)], defaultValue);
}

export function u8(value: number): Uint8Array {
  const result = new Uint8Array(1);
  result[0] = value;
  return result;
}

export function f32ToU8(value: number): Uint8Array {
  const view = new Float32Array(1);
  view[0] = value;
  return new Uint8Array(view.buffer);
}

export function i32ToU8(value: number): Uint8Array {
  const view = new Int32Array(1);
  view[0] = value;
  return new Uint8Array(view.buffer);
}

export function boolToU8(value: boolean): Uint8Array {
  return u8(value ? 1 : 0);
}

export function uuidToU8(id: unknown): Uint8Array {
  const u32 = getU32(id as any);
  return new Uint8Array(u32.buffer.slice(u32.byteOffset, u32.byteOffset + u32.byteLength));
}

export function serializeUuid(id: unknown): Uint32Array {
  try {
    if (id == null) {
      return zero;
    }

    return getU32(ensureUuid(id as any));
  } catch {
    return zero;
  }
}

export function translateShapeType(type: unknown): number {
  return translate('shape-type', type, 'rect');
}

export function translateStrokeLinecap(value: unknown): number {
  return translate('stroke-linecap', value, 'butt');
}

export function translateStrokeLinejoin(value: unknown): number {
  return translate('stroke-linejoin', value, 'miter');
}

export function translateFillRule(value: unknown): number {
  return translate('fill-rule', value, 'nonzero');
}

export function translateStrokeStyle(value: unknown): number {
  return translate('stroke-style', value, 'solid');
}

export function translateStrokeCap(value: unknown): number {
  return translate('stroke-cap', value, 'none');
}

export function serializePathAttrs(attrs: Record<string, unknown>): string {
  return Object.entries(attrs ?? {}).reduce((acc, [key, value]) => {
    return concat(acc, key.replace(/[A-Z]/g, (match) => `-${match.toLowerCase()}`), '\0', value, '\0');
  }, '');
}

export function translateBlendMode(value: unknown): number {
  return translate('blend-mode', value, 'normal');
}

export function translateConstraintH(value: unknown): number {
  return translate('constraint-h', value, 'none');
}

export function translateConstraintV(value: unknown): number {
  return translate('constraint-v', value, 'none');
}

export function translateBoolType(value: unknown): number {
  return translate('bool-type', value, 'union');
}

export function translateBlurType(value: unknown): number {
  return translate('blur-type', value, 'layer-blur');
}

export function translateLayoutFlexDir(value: unknown): number {
  return translate('flex-direction', value, 'row');
}

export function translateLayoutGridDir(value: unknown): number {
  return translate('grid-direction', value, 'row');
}

export function translateLayoutAlignItems(value: unknown): number {
  return translate('align-items', value, 'start');
}

export function translateLayoutAlignContent(value: unknown): number {
  return translate('align-content', value, 'stretch');
}

export function translateLayoutJustifyItems(value: unknown): number {
  return translate('justify-items', value, 'start');
}

export function translateLayoutJustifyContent(value: unknown): number {
  return translate('justify-content', value, 'stretch');
}

export function translateLayoutWrapType(value: unknown): number {
  return translate('wrap-type', value, 'nowrap');
}

export function translateGridTrackType(value: unknown): number {
  const values = getSerializerMap('grid-track-type');
  const resolved = values[nameOf(value)];

  if (resolved == null) {
    throw new Error(`Unknown grid track type: ${value}`);
  }

  return resolved;
}

export function translateLayoutSizing(value: unknown): number {
  return translate('sizing', value, 'fix');
}

export function translateAlignSelf(value: unknown): number {
  return translate('align-self', value, 'none');
}

export function translateJustifySelf(value: unknown): number {
  return translate('justify-self', value, 'none');
}

export function translateShadowStyle(value: unknown): number {
  return translate('shadow-style', value, 'drop-shadow');
}

export function translateStructureModifierType(value: unknown): number {
  switch (value) {
    case 'remove-children':
      return 1;
    case 'add-children':
      return 2;
    case 'scale-content':
      return 3;
    default:
      throw new Error(`Unknown structure modifier type: ${value}`);
  }
}

export function translateGrowType(value: unknown): number {
  return translate('grow-type', value, 'fixed');
}

export function translateVerticalAlign(value: unknown): number {
  return translate('vertical-align', value, 'top');
}

export function translateTextAlign(value: unknown): number {
  return translate('text-align', value, 'left');
}

export function translateTextTransform(value: unknown): number {
  return translate('text-transform', value, 'none');
}

export function translateTextDecoration(value: unknown): number {
  return translate('text-decoration', value, 'none');
}

export function translateTextDirection(value: unknown): number {
  return translate('text-direction', value, 'ltr');
}

export function translateFontStyle(value: unknown): number {
  const values = getSerializerMap('font-style');
  const normal = values.normal ?? 0;

  if (value === 'italic') {
    return values.italic ?? normal;
  }

  return normal;
}

export function translateBrowser(value: unknown): number {
  switch (value) {
    case 'firefox':
      return 0;
    case 'chrome':
      return 1;
    case 'safari':
      return 2;
    case 'edge':
      return 3;
    default:
      return 4;
  }
}

export function serializeVec<T>(first: T, second: T): [T, T] {
  return vec2(first, second);
}

export { zeroUuid };

