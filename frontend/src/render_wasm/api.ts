import { debounce } from './util/functions';
import { call } from './helpers';
import * as mem from './mem';
import * as mem32 from './mem/heap32';
import * as serializers from './serializers';
import * as colorSerializers from './serializers/color';
import * as deserializers from './deserializers';
import * as performance from './performance';
import { getU32, uuid as ensureUuid, zero } from './uuid';
import { internalModule, contextInitialized, setContextInitialized, setInternalModule, setSerializers } from './wasm';
import { enabled as debugEnabled } from './util/debug';
import { ceil } from './common/math';
import { error as logError } from './common/logging';
import * as fills from './types/fills';
import * as fillsImpl from './types/fills_impl';
import * as texts from './api/texts';
import * as fonts from './api/fonts';
import { resolveImageUrl as resolveImageUrlFromConfig } from './config';

type U32Buffer = Uint32Array;
type ShapeId = string;
type AnyShape = Record<string, any>;
type PendingEntry = { key?: string; callback: () => unknown | Promise<unknown> } | (() => unknown | Promise<unknown>);

export const UUID_U8_SIZE = 16;
export const UUID_U32_SIZE = UUID_U8_SIZE / 4;

const MODIFIER_U8_SIZE = 40;
const MODIFIER_U32_SIZE = MODIFIER_U8_SIZE / 4;
const MODIFIER_TRANSFORM_U8_OFFSET_SIZE = 16;

const GRID_LAYOUT_ROW_U8_SIZE = 8;
const GRID_LAYOUT_COLUMN_U8_SIZE = 8;
const GRID_LAYOUT_CELL_U8_SIZE = 36;

const MAX_BUFFER_CHUNK_SIZE = 256 * 1024;

const useDpr = false;
const dpr = useDpr ? (typeof window !== 'undefined' ? window.devicePixelRatio ?? 1 : 1) : 1;

function readShapeProp<T>(shape: AnyShape | null | undefined, ...keys: string[]): T | undefined {
  if (!shape) return undefined;
  for (const key of keys) {
    if (key in shape) {
      return shape[key] as T;
    }
  }
  return undefined;
}

function toArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) {
    return value as T[];
  }

  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, T>);
  }

  return [];
}

function hasLayoutChild(shape: AnyShape): boolean {
  return Boolean(
    readShapeProp(shape, 'layoutItemMargin', 'layout-item-margin') ||
      readShapeProp(shape, 'layoutItemHSizing', 'layout-item-h-sizing') ||
      readShapeProp(shape, 'layoutItemVSizing', 'layout-item-v-sizing') ||
      readShapeProp(shape, 'layoutItemAbsolute', 'layout-item-absolute'),
  );
}

function hasFlexLayout(shape: AnyShape): boolean {
  const layout = readShapeProp<string>(shape, 'layout', 'layout-mode');
  return layout === 'flex' || Boolean(readShapeProp(shape, 'layoutFlexDir', 'layout-flex-dir'));
}

function hasGridLayout(shape: AnyShape): boolean {
  const layout = readShapeProp<string>(shape, 'layout', 'layout-mode');
  if (layout === 'grid') return true;
  if (readShapeProp(shape, 'layoutGridDir', 'layout-grid-dir')) return true;
  if (toArray(readShapeProp(shape, 'layoutGridRows', 'layout-grid-rows')).length > 0) return true;
  return false;
}

function toGradientDescriptor(raw: any) {
  if (!raw) {
    return null;
  }

  const stopsRaw = Array.isArray(raw.stops) ? raw.stops : [];
  const stops = stopsRaw.map((stop: any) => ({
    color: stop?.color ?? stop?.['color'] ?? '#000000',
    opacity: stop?.opacity ?? stop?.['opacity'] ?? 1,
    offset: stop?.offset ?? stop?.['offset'] ?? 0,
  }));

  return {
    type: raw.type ?? raw['type'] ?? 'linear',
    startX: raw.startX ?? raw['start-x'] ?? 0,
    startY: raw.startY ?? raw['start-y'] ?? 0,
    endX: raw.endX ?? raw['end-x'] ?? 0,
    endY: raw.endY ?? raw['end-y'] ?? 0,
    width: raw.width ?? raw['width'] ?? 0,
    stops,
  };
}

function getTimestamp(): number {
  const perf = globalThis?.performance;
  return typeof perf?.now === 'function' ? perf.now() : Date.now();
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      reject(new Error('Image constructor is not available in this environment.'));
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (event) => {
      if (event instanceof ErrorEvent && event.error) {
        reject(event.error);
      } else {
        reject(new Error(`Failed to load image: ${url}`));
      }
    };
    img.src = url;
  });
}

function getWebGLContext(): WebGLRenderingContext | WebGL2RenderingContext | null {
  if (!contextInitialized) {
    return null;
  }

  const glObj = (internalModule as any)?.GL;
  if (!glObj) {
    return null;
  }

  const currentContext = glObj.currentContext;
  if (!currentContext) {
    return null;
  }

  return currentContext.GLctx ?? null;
}

function createWebGLTextureFromImage(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  image: TexImageSource,
): WebGLTexture | null {
  const texture = gl.createTexture();
  if (!texture) {
    return null;
  }

  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.bindTexture(gl.TEXTURE_2D, null);

  return texture;
}

function getTextureIdForGLObject(glObj: any, texture: WebGLTexture): number | null {
  if (!glObj?.getNewId || !glObj?.textures) {
    return null;
  }

  const id = glObj.getNewId(glObj.textures);
  glObj.textures[id] = texture;
  return id;
}

function isImageCached(imageId: string, thumbnail: boolean): boolean {
  const uuid = ensureUuid(imageId);
  const buffer = getU32(uuid);
  const result = call(
    internalModule,
    '_is_image_cached',
    buffer[0],
    buffer[1],
    buffer[2],
    buffer[3],
    thumbnail ? 1 : 0,
  ) as number;
  return result !== 0;
}

function createImageFetch(shapeId: ShapeId, imageId: string, thumbnail: boolean): PendingEntry | null {
  const url = resolveImageUrlFromConfig(imageId, { thumbnail });
  if (!url) {
    return null;
  }

  const key = `${ensureUuid(imageId)}:${thumbnail ? 'thumb' : 'full'}`;

  return {
    key,
    callback: async () => {
      let allocated = false;
      try {
        const img = await loadImageElement(url);
        const gl = getWebGLContext();
        if (!gl) {
          return;
        }

        const texture = createWebGLTextureFromImage(gl, img);
        if (!texture) {
          return;
        }

        const glObj = (internalModule as any)?.GL;
        if (!glObj) {
          return;
        }

        const textureId = getTextureIdForGLObject(glObj, texture);
        if (textureId == null) {
          return;
        }

        const offset = mem.allocToOffset32(48);
        allocated = true;
        const heap32 = mem.getHeapU32();

        let cursor = offset;
        cursor = mem32.writeUuid(cursor, heap32, ensureUuid(shapeId));
        cursor = mem32.writeUuid(cursor, heap32, ensureUuid(imageId));
        heap32[cursor] = thumbnail ? 1 : 0;
        heap32[cursor + 1] = textureId;
        heap32[cursor + 2] = img.width;
        heap32[cursor + 3] = img.height;

        call(internalModule, '_store_image_from_texture');
      } catch (error) {
        logError('Could not fetch image for render wasm', {
          imageId,
          thumbnail,
          error,
        });
      } finally {
        if (allocated) {
          mem.free();
        }
      }
    },
  };
}

function processFillImage(shapeId: ShapeId, fillImage: any, thumbnail: boolean): PendingEntry | null {
  if (!fillImage) {
    return null;
  }

  const imageId =
    typeof fillImage === 'string' ? fillImage : readShapeProp<string>(fillImage, 'id');
  if (!imageId) {
    return null;
  }

  if (isImageCached(imageId, thumbnail)) {
    return null;
  }

  return createImageFetch(shapeId, imageId, thumbnail);
}

export function getStaticMarkup(_shape: unknown): string {
  // TODO: implement proper shape-to-SVG serialization.
  return '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
}

function render(timestamp: number): void {
  if (!contextInitialized) {
    return;
  }

  call(internalModule, '_render', timestamp);
  (internalModule as any).internalFrameId = null;

  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent('wasm:render'));
  }
}

export const setViewRender = debounce((timestamp: number) => {
  call(internalModule, '_set_view_end');
  render(timestamp);
}, 200);

const pendingRender = { value: false };

export function requestRender(): void {
  if (pendingRender.value) {
    return;
  }

  pendingRender.value = true;

  if (typeof window === 'undefined') {
    pendingRender.value = false;
    render(getTimestamp());
    return;
  }

  window.requestAnimationFrame((ts) => {
    pendingRender.value = false;
    render(ts);
  });
}

export function useShape(id: ShapeId): void {
  if (!contextInitialized) {
    return;
  }

  const buffer = getU32(id);
  call(internalModule, '_use_shape', buffer[0], buffer[1], buffer[2], buffer[3]);
}

export function setParentId(id: ShapeId | null | undefined): void {
  const buffer = getU32(id ?? zero);
  call(internalModule, '_set_parent', buffer[0], buffer[1], buffer[2], buffer[3]);
}

export function setShapeClipContent(clip: boolean): void {
  call(internalModule, '_set_shape_clip_content', clip);
}

export function setShapeType(type: unknown): void {
  call(internalModule, '_set_shape_type', serializers.translateShapeType(type));
}

export function setMasked(masked: boolean): void {
  call(internalModule, '_set_shape_masked_group', masked);
}

export function setShapeSelrect(selrect: Record<string, number> | null | undefined): void {
  const x1 = selrect?.x1 ?? 0;
  const y1 = selrect?.y1 ?? 0;
  const x2 = selrect?.x2 ?? 0;
  const y2 = selrect?.y2 ?? 0;

  call(internalModule, '_set_shape_selrect', x1, y1, x2, y2);
}

export function setShapeTransform(transform: Record<string, number> | null | undefined): void {
  const matrix = {
    a: transform?.a ?? 1,
    b: transform?.b ?? 0,
    c: transform?.c ?? 0,
    d: transform?.d ?? 1,
    e: transform?.e ?? 0,
    f: transform?.f ?? 0,
  };

  call(internalModule, '_set_shape_transform', matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
}

export function setShapeRotation(rotation: number | null | undefined): void {
  call(internalModule, '_set_shape_rotation', rotation ?? 0);
}

export function setShapeChildren(children: ShapeId[]): void {
  performance.beginMeasure('set-shape-children');

  switch (children.length) {
    case 0:
      call(internalModule, '_set_children_0');
      break;
    case 1: {
      const buffer = getU32(children[0]);
      call(internalModule, '_set_children_1', buffer[0], buffer[1], buffer[2], buffer[3]);
      break;
    }
    case 2: {
      const [c1, c2] = children;
      const b1 = getU32(c1);
      const b2 = getU32(c2);
      call(
        internalModule,
        '_set_children_2',
        b1[0],
        b1[1],
        b1[2],
        b1[3],
        b2[0],
        b2[1],
        b2[2],
        b2[3],
      );
      break;
    }
    case 3: {
      const [c1, c2, c3] = children;
      const b1 = getU32(c1);
      const b2 = getU32(c2);
      const b3 = getU32(c3);
      call(
        internalModule,
        '_set_children_3',
        b1[0],
        b1[1],
        b1[2],
        b1[3],
        b2[0],
        b2[1],
        b2[2],
        b2[3],
        b3[0],
        b3[1],
        b3[2],
        b3[3],
      );
      break;
    }
    case 4: {
      const [c1, c2, c3, c4] = children;
      const b1 = getU32(c1);
      const b2 = getU32(c2);
      const b3 = getU32(c3);
      const b4 = getU32(c4);
      call(
        internalModule,
        '_set_children_4',
        b1[0],
        b1[1],
        b1[2],
        b1[3],
        b2[0],
        b2[1],
        b2[2],
        b2[3],
        b3[0],
        b3[1],
        b3[2],
        b3[3],
        b4[0],
        b4[1],
        b4[2],
        b4[3],
      );
      break;
    }
    case 5: {
      const [c1, c2, c3, c4, c5] = children;
      const b1 = getU32(c1);
      const b2 = getU32(c2);
      const b3 = getU32(c3);
      const b4 = getU32(c4);
      const b5 = getU32(c5);
      call(
        internalModule,
        '_set_children_5',
        b1[0],
        b1[1],
        b1[2],
        b1[3],
        b2[0],
        b2[1],
        b2[2],
        b2[3],
        b3[0],
        b3[1],
        b3[2],
        b3[3],
        b4[0],
        b4[1],
        b4[2],
        b4[3],
        b5[0],
        b5[1],
        b5[2],
        b5[3],
      );
      break;
    }
    default: {
      const heap = mem.getHeapU32();
      const size = mem.getAllocSize(children as unknown as { length: number }, UUID_U8_SIZE);
      const offset = mem.allocToOffset32(size);
      let current = offset;

      for (const child of children) {
        current = mem32.writeUuid(current, heap, child);
      }

      call(internalModule, '_set_children');
      break;
    }
  }

  performance.endMeasure('set-shape-children');
}

export function setShapeFills(
  shapeId: ShapeId,
  input: fills.Fill[] | fills.BinaryFills | null | undefined,
  thumbnail = false,
): unknown[] {
  if (!input || (Array.isArray(input) && input.length === 0)) {
    call(internalModule, '_clear_shape_fills');
    return [];
  }

  const binary = fills.coerce(input);
  const offset = mem.allocToOffset32(fills.getByteSize(binary));
  const heap = mem.getHeapU32();

  fills.writeTo(binary, heap, offset);
  call(internalModule, '_set_shape_fills');

  const pending: PendingEntry[] = [];

  for (const fill of binary.fills) {
    if ('fillImage' in fill && fill.fillImage) {
      const entry = processFillImage(shapeId, fill.fillImage, thumbnail);
      if (entry) {
        pending.push(entry);
      }
    }
  }

  return pending;
}

export function setShapeStrokes(
  shapeId: ShapeId,
  strokesInput: unknown[] | null | undefined,
  thumbnail = false,
): unknown[] {
  call(internalModule, '_clear_shape_strokes');
  const strokes = toArray<any>(strokesInput);
  const pending: PendingEntry[] = [];

  if (!strokes.length) {
    return pending;
  }

  const heapU8 = mem.getHeapU8();
  const dataView = new DataView(heapU8.buffer);

  for (const stroke of strokes) {
    if (!stroke) {
      continue;
    }

    const opacity = readShapeProp<number>(stroke, 'strokeOpacity', 'stroke-opacity') ?? 1;
    const color = readShapeProp<string>(stroke, 'strokeColor', 'stroke-color');
    const gradientRaw = readShapeProp<any>(stroke, 'strokeColorGradient', 'stroke-color-gradient');
    const gradient = toGradientDescriptor(gradientRaw);
    const image = readShapeProp<any>(stroke, 'strokeImage', 'stroke-image');
    const width = readShapeProp<number>(stroke, 'strokeWidth', 'stroke-width') ?? 1;
    const align = readShapeProp<string>(stroke, 'strokeAlignment', 'stroke-alignment');
    const style = serializers.translateStrokeStyle(readShapeProp(stroke, 'strokeStyle', 'stroke-style'));
    const capStart = serializers.translateStrokeCap(readShapeProp(stroke, 'strokeCapStart', 'stroke-cap-start'));
    const capEnd = serializers.translateStrokeCap(readShapeProp(stroke, 'strokeCapEnd', 'stroke-cap-end'));

    switch (align) {
      case 'inner':
        call(internalModule, '_add_shape_inner_stroke', width, style, capStart, capEnd);
        break;
      case 'outer':
        call(internalModule, '_add_shape_outer_stroke', width, style, capStart, capEnd);
        break;
      default:
        call(internalModule, '_add_shape_center_stroke', width, style, capStart, capEnd);
        break;
    }

    const offset = mem.alloc(fillsImpl.FILL_U8_SIZE);

    if (gradient) {
      fillsImpl.writeGradientFill(offset, dataView, opacity, gradient);
      call(internalModule, '_add_shape_stroke_fill');
      continue;
    }

    if (image && image.id) {
      fillsImpl.writeImageFill(offset, dataView, opacity, {
        id: ensureUuid(image.id),
        width: image.width ?? 0,
        height: image.height ?? 0,
        keepAspectRatio: Boolean(image.keepAspectRatio ?? image['keep-aspect-ratio']),
      });
      call(internalModule, '_add_shape_stroke_fill');
      const entry = processFillImage(shapeId, image, thumbnail);
      if (entry) {
        pending.push(entry);
      }
      continue;
    }

    if (color) {
      fillsImpl.writeSolidFill(offset, dataView, opacity, color);
      call(internalModule, '_add_shape_stroke_fill');
    }
  }

  return pending;
}

export function setShapeShadows(shadows: any[] | null | undefined): void {
  call(internalModule, '_clear_shape_shadows');
  const list = toArray<any>(shadows);
  for (const shadow of list) {
    if (!shadow) continue;
    const color = readShapeProp<any>(shadow, 'color') ?? {};
    const rgba = colorSerializers.hexToU32argb(
      readShapeProp<string>(color, 'color', 'fillColor') ?? '#000000',
      readShapeProp<number>(color, 'opacity') ?? 1,
    );
    const blur = readShapeProp<number>(shadow, 'blur') ?? 0;
    const spread = readShapeProp<number>(shadow, 'spread') ?? 0;
    const offsetX = readShapeProp<number>(shadow, 'offsetX', 'offset-x') ?? 0;
    const offsetY = readShapeProp<number>(shadow, 'offsetY', 'offset-y') ?? 0;
    const style = serializers.translateShadowStyle(readShapeProp(shadow, 'style'));
    const hidden = Boolean(readShapeProp(shadow, 'hidden'));
    call(internalModule, '_add_shape_shadow', rgba, blur, spread, offsetX, offsetY, style, hidden);
  }
}

export function setShapePathAttrs(attrs: Record<string, unknown> | null | undefined): void {
  if (!attrs) {
    call(internalModule, '_set_shape_svg_attrs', 0, 0, 0, true);
    return;
  }

  const allowedKeys = new Set(['fill', 'fillRule', 'strokeLinecap', 'strokeLinejoin']);
  const filtered: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(attrs)) {
    if (allowedKeys.has(key)) {
      filtered[key] = value;
    }
  }

  const fillRule = serializers.translateFillRule(filtered.fillRule);
  const strokeLinecap = serializers.translateStrokeLinecap(filtered.strokeLinecap);
  const strokeLinejoin = serializers.translateStrokeLinejoin(filtered.strokeLinejoin);
  const fillNone = filtered.fill === 'none';

  call(internalModule, '_set_shape_svg_attrs', fillRule, strokeLinecap, strokeLinejoin, fillNone);
}

export function setShapePathContent(content: Uint8Array | ArrayBuffer): void {
  const byteLength = content instanceof Uint8Array ? content.byteLength : content.byteLength;
  const chunkSize = Math.floor(MAX_BUFFER_CHUNK_SIZE / 4);
  const paddedSize = 4 * ceil(byteLength / 4);
  const buffer = content instanceof Uint8Array ? content : new Uint8Array(content);

  call(internalModule, '_start_shape_path_buffer');

  const heap = mem.getHeapU32();

  for (let offset = 0; offset < paddedSize; offset += chunkSize * 4) {
    const end = Math.min(paddedSize, offset + chunkSize * 4);
    const chunk = buffer.subarray(offset, end);
    const chunkU32 = new Uint32Array(chunk.buffer, chunk.byteOffset, Math.floor(chunk.length / 4));
    const heapOffset = mem.allocToOffset32(chunkU32.byteLength);
    heap.set(chunkU32, heapOffset);
    call(internalModule, '_set_shape_path_chunk_buffer');
  }

  call(internalModule, '_set_shape_path_buffer');
}

export function setShapeSvgRawContent(content: string): void {
  const size = (content?.length ?? 0) + 1;
  const offset = mem.alloc(size);
  call(internalModule, 'stringToUTF8', content, offset, size);
  call(internalModule, '_set_shape_svg_raw_content');
}

export function setShapeBlendMode(blendMode: unknown): void {
  call(internalModule, '_set_shape_blend_mode', serializers.translateBlendMode(blendMode));
}

export function setShapeTextImages(shapeId: ShapeId, content: unknown, thumbnail = false): unknown[] {
  const pending: PendingEntry[] = [];

  if (!content || typeof content !== 'object') {
    return pending;
  }

  const paragraphSet = toArray<any>((content as any).children)[0];
  if (!paragraphSet) {
    return pending;
  }

  const paragraphs = toArray<any>(paragraphSet.children);

  for (const paragraph of paragraphs) {
    const spans = toArray<any>(paragraph?.children);

    for (const span of spans) {
      const fillsList = toArray<any>(readShapeProp(span, 'fills'));
      for (const fill of fillsList) {
        const fillImage = readShapeProp(fill, 'fillImage', 'fill-image');
        const entry = processFillImage(shapeId, fillImage, thumbnail);
        if (entry) {
          pending.push(entry);
        }
      }
    }
  }

  return pending;
}

export function setShapeTextContent(shapeId: ShapeId, content: any): unknown[] {
  call(internalModule, '_clear_shape_text');

  if (!content?.children?.length) {
    return [];
  }

  const paragraphSet = content.children[0];
  const paragraphs: any[] = toArray(paragraphSet?.children);

  let hasEmoji = false;
  let languages = new Set<string>();

  for (const paragraph of paragraphs) {
    const spans: any[] = toArray(paragraph?.children);
    if (!spans.length) {
      continue;
    }

    const text = spans.map((span) => readShapeProp(span, 'text', ':text', 'value') ?? '').join('');
    if (!hasEmoji && texts.containsEmoji(text)) {
      hasEmoji = true;
    }

    languages = texts.collectUsedLanguages(languages, text);

    texts.writeShapeText(
      spans as texts.SpanInput[],
      paragraph as texts.ParagraphInput,
      text,
    );
  }

  const fontSpecs: fonts.FontSpec[] = Array.isArray(content?.fonts) ? content.fonts : [];
  let fontsToStore = fontSpecs;

  if (hasEmoji) {
    fontsToStore = fonts.addEmojiFont(fontsToStore);
  }

  fontsToStore = fonts.addNotoFonts(fontsToStore, languages.values());
  const fontCallbacks = fonts.storeFonts(shapeId, fontsToStore);

  call(internalModule, '_update_shape_text_layout');
  return fontCallbacks;
}

export function setShapeVerticalAlign(align: unknown): void {
  call(internalModule, '_set_shape_vertical_align', serializers.translateVerticalAlign(align));
}

export function setShapeOpacity(opacity: number | null | undefined): void {
  call(internalModule, '_set_shape_opacity', opacity ?? 1);
}

export function setConstraintsH(constraint: unknown): void {
  if (constraint == null) {
    return;
  }

  call(internalModule, '_set_shape_constraint_h', serializers.translateConstraintH(constraint));
}

export function setConstraintsV(constraint: unknown): void {
  if (constraint == null) {
    return;
  }

  call(internalModule, '_set_shape_constraint_v', serializers.translateConstraintV(constraint));
}

export function setShapeConstraints(constraintH: unknown, constraintV: unknown): void {
  call(internalModule, '_clear_shape_constraints');
  setConstraintsH(constraintH);
  setConstraintsV(constraintV);
}

export function setShapeHidden(hidden: boolean): void {
  call(internalModule, '_set_shape_hidden', hidden);
}

export function setShapeBoolType(boolType: unknown): void {
  call(internalModule, '_set_shape_bool_type', serializers.translateBoolType(boolType));
}

export function setShapeBlur(blur: Record<string, unknown> | null | undefined): void {
  if (!blur) {
    call(internalModule, '_clear_shape_blur');
    return;
  }

  const type = serializers.translateBlurType(blur.type);
  const hidden = !!blur.hidden;
  const value = Number(blur.value ?? 0);
  call(internalModule, '_set_shape_blur', type, hidden, value);
}

export function setShapeCorners(corners: Array<number | null | undefined>): void {
  const [r1 = 0, r2 = 0, r3 = 0, r4 = 0] = corners;
  call(internalModule, '_set_shape_corners', r1 ?? 0, r2 ?? 0, r3 ?? 0, r4 ?? 0);
}

export function setShapeGrowType(growType: unknown): void {
  call(internalModule, '_set_shape_grow_type', serializers.translateGrowType(growType));
}

function setFlexLayout(shape: AnyShape): void {
  const dir = serializers.translateLayoutFlexDir(readShapeProp(shape, 'layoutFlexDir', 'layout-flex-dir') ?? 'row');
  const gap = readShapeProp<any>(shape, 'layoutGap', 'layout-gap') ?? {};
  const rowGap = readShapeProp<number>(gap, 'rowGap', 'row-gap') ?? 0;
  const columnGap = readShapeProp<number>(gap, 'columnGap', 'column-gap') ?? 0;

  const alignItems = serializers.translateLayoutAlignItems(readShapeProp(shape, 'layoutAlignItems', 'layout-align-items'));
  const alignContent = serializers.translateLayoutAlignContent(readShapeProp(shape, 'layoutAlignContent', 'layout-align-content'));
  const justifyItems = serializers.translateLayoutJustifyItems(readShapeProp(shape, 'layoutJustifyItems', 'layout-justify-items'));
  const justifyContent = serializers.translateLayoutJustifyContent(readShapeProp(shape, 'layoutJustifyContent', 'layout-justify-content'));
  const wrapType = serializers.translateLayoutWrapType(readShapeProp(shape, 'layoutWrapType', 'layout-wrap-type'));

  const padding = readShapeProp<any>(shape, 'layoutPadding', 'layout-padding') ?? {};
  const paddingTop = readShapeProp<number>(padding, 'p1') ?? 0;
  const paddingRight = readShapeProp<number>(padding, 'p2') ?? 0;
  const paddingBottom = readShapeProp<number>(padding, 'p3') ?? 0;
  const paddingLeft = readShapeProp<number>(padding, 'p4') ?? 0;

  call(
    internalModule,
    '_set_flex_layout_data',
    dir,
    rowGap,
    columnGap,
    alignItems,
    alignContent,
    justifyItems,
    justifyContent,
    wrapType,
    paddingTop,
    paddingRight,
    paddingBottom,
    paddingLeft,
  );
}

function setGridLayoutData(shape: AnyShape): void {
  const dir = serializers.translateLayoutGridDir(readShapeProp(shape, 'layoutGridDir', 'layout-grid-dir') ?? 'row');
  const gap = readShapeProp<any>(shape, 'layoutGap', 'layout-gap') ?? {};
  const rowGap = readShapeProp<number>(gap, 'rowGap', 'row-gap') ?? 0;
  const columnGap = readShapeProp<number>(gap, 'columnGap', 'column-gap') ?? 0;

  const alignItems = serializers.translateLayoutAlignItems(readShapeProp(shape, 'layoutAlignItems', 'layout-align-items'));
  const alignContent = serializers.translateLayoutAlignContent(readShapeProp(shape, 'layoutAlignContent', 'layout-align-content'));
  const justifyItems = serializers.translateLayoutJustifyItems(readShapeProp(shape, 'layoutJustifyItems', 'layout-justify-items'));
  const justifyContent = serializers.translateLayoutJustifyContent(readShapeProp(shape, 'layoutJustifyContent', 'layout-justify-content'));

  const padding = readShapeProp<any>(shape, 'layoutPadding', 'layout-padding') ?? {};
  const paddingTop = readShapeProp<number>(padding, 'p1') ?? 0;
  const paddingRight = readShapeProp<number>(padding, 'p2') ?? 0;
  const paddingBottom = readShapeProp<number>(padding, 'p3') ?? 0;
  const paddingLeft = readShapeProp<number>(padding, 'p4') ?? 0;

  call(
    internalModule,
    '_set_grid_layout_data',
    dir,
    rowGap,
    columnGap,
    alignItems,
    alignContent,
    justifyItems,
    justifyContent,
    paddingTop,
    paddingRight,
    paddingBottom,
    paddingLeft,
  );
}

function setGridLayoutRows(entries: any[]): void {
  if (!entries.length) {
    call(internalModule, '_set_grid_rows');
    return;
  }

  const size = mem.getAllocSize(entries as unknown as { length: number }, GRID_LAYOUT_ROW_U8_SIZE);
  const offset = mem.alloc(size);
  const view = mem.getDataView();

  let cursor = offset;
  for (const entry of entries) {
    const start = cursor;
    const type = serializers.translateGridTrackType(readShapeProp(entry, 'type'));
    const value = readShapeProp<number>(entry, 'value') ?? 0;
    cursor = mem.writeU8(cursor, view, type);
    cursor += 3;
    cursor = mem.writeF32(cursor, view, value);
    cursor = mem.assertWritten(cursor, start, GRID_LAYOUT_ROW_U8_SIZE);
  }

  call(internalModule, '_set_grid_rows');
}

function setGridLayoutColumns(entries: any[]): void {
  if (!entries.length) {
    call(internalModule, '_set_grid_columns');
    return;
  }

  const size = mem.getAllocSize(entries as unknown as { length: number }, GRID_LAYOUT_COLUMN_U8_SIZE);
  const offset = mem.alloc(size);
  const view = mem.getDataView();

  let cursor = offset;
  for (const entry of entries) {
    const start = cursor;
    const type = serializers.translateGridTrackType(readShapeProp(entry, 'type'));
    const value = readShapeProp<number>(entry, 'value') ?? 0;
    cursor = mem.writeU8(cursor, view, type);
    cursor += 3;
    cursor = mem.writeF32(cursor, view, value);
    cursor = mem.assertWritten(cursor, start, GRID_LAYOUT_COLUMN_U8_SIZE);
  }

  call(internalModule, '_set_grid_columns');
}

function setGridLayoutCells(cells: any[]): void {
  if (!cells.length) {
    call(internalModule, '_set_grid_cells');
    return;
  }

  const size = mem.getAllocSize(cells as unknown as { length: number }, GRID_LAYOUT_CELL_U8_SIZE);
  const offset = mem.alloc(size);
  const view = mem.getDataView();

  let cursor = offset;
  for (const cell of cells) {
    const start = cursor;
    const row = readShapeProp<number>(cell, 'row') ?? 0;
    const rowSpan = readShapeProp<number>(cell, 'rowSpan', 'row-span') ?? 1;
    const column = readShapeProp<number>(cell, 'column') ?? 0;
    const columnSpan = readShapeProp<number>(cell, 'columnSpan', 'column-span') ?? 1;
    const alignSelf = serializers.translateAlignSelf(readShapeProp(cell, 'alignSelf', 'align-self'));
    const justifySelf = serializers.translateJustifySelf(readShapeProp(cell, 'justifySelf', 'justify-self'));
    const shapes = toArray<ShapeId>(readShapeProp(cell, 'shapes'));
    const shapeId = shapes[0] ?? zero;

    cursor = mem.writeI32(cursor, view, row);
    cursor = mem.writeI32(cursor, view, rowSpan);
    cursor = mem.writeI32(cursor, view, column);
    cursor = mem.writeI32(cursor, view, columnSpan);
    cursor = mem.writeU8(cursor, view, alignSelf);
    cursor = mem.writeU8(cursor, view, justifySelf);
    cursor += 2;
    cursor = mem.writeUuid(cursor, view, shapeId);
    cursor = mem.assertWritten(cursor, start, GRID_LAYOUT_CELL_U8_SIZE);
  }

  call(internalModule, '_set_grid_cells');
}

function setGridLayout(shape: AnyShape): void {
  setGridLayoutData(shape);
  setGridLayoutRows(toArray(readShapeProp(shape, 'layoutGridRows', 'layout-grid-rows')));
  setGridLayoutColumns(toArray(readShapeProp(shape, 'layoutGridColumns', 'layout-grid-columns')));
  setGridLayoutCells(toArray(readShapeProp(shape, 'layoutGridCells', 'layout-grid-cells')));
}

function setLayoutChild(shape: AnyShape): void {
  const margins = readShapeProp<any>(shape, 'layoutItemMargin', 'layout-item-margin') ?? {};
  const marginTop = readShapeProp<number>(margins, 'm1') ?? 0;
  const marginRight = readShapeProp<number>(margins, 'm2') ?? 0;
  const marginBottom = readShapeProp<number>(margins, 'm3') ?? 0;
  const marginLeft = readShapeProp<number>(margins, 'm4') ?? 0;

  const hSizing = serializers.translateLayoutSizing(readShapeProp(shape, 'layoutItemHSizing', 'layout-item-h-sizing'));
  const vSizing = serializers.translateLayoutSizing(readShapeProp(shape, 'layoutItemVSizing', 'layout-item-v-sizing'));
  const alignSelf = serializers.translateAlignSelf(readShapeProp(shape, 'layoutItemAlignSelf', 'layout-item-align-self'));

  const maxH = readShapeProp<number>(shape, 'layoutItemMaxH', 'layout-item-max-h');
  const minH = readShapeProp<number>(shape, 'layoutItemMinH', 'layout-item-min-h');
  const maxW = readShapeProp<number>(shape, 'layoutItemMaxW', 'layout-item-max-w');
  const minW = readShapeProp<number>(shape, 'layoutItemMinW', 'layout-item-min-w');

  const isAbsolute = Boolean(readShapeProp(shape, 'layoutItemAbsolute', 'layout-item-absolute'));
  const zIndex = readShapeProp<number>(shape, 'layoutItemZIndex', 'layout-item-z-index') ?? 0;

  call(
    internalModule,
    '_set_layout_child_data',
    marginTop,
    marginRight,
    marginBottom,
    marginLeft,
    hSizing,
    vSizing,
    maxH != null,
    maxH ?? 0,
    minH != null,
    minH ?? 0,
    maxW != null,
    maxW ?? 0,
    minW != null,
    minW ?? 0,
    alignSelf ?? 0,
    isAbsolute,
    zIndex,
  );
}

function setShapeLayout(shape: AnyShape, _objects: Record<string, AnyShape>): void {
  clearLayout();

  if (hasLayoutChild(shape)) {
    setLayoutChild(shape);
  }

  if (hasFlexLayout(shape)) {
    setFlexLayout(shape);
  }

  if (hasGridLayout(shape)) {
    setGridLayout(shape);
  }
}

function updateTextLayouts(shapes: AnyShape[]): void {
  for (const shape of shapes) {
    if (shape?.type === 'text' && shape?.id) {
      fonts.updateTextLayout(shape.id);
    }
  }
}

async function runPending(entries: unknown[]): Promise<void> {
  const seen = new Set<string>();

  for (const entry of entries ?? []) {
    let callback: (() => unknown | Promise<unknown>) | undefined;
    let key: string | undefined;

    if (typeof entry === 'function') {
      callback = entry as () => unknown | Promise<unknown>;
    } else if (
      entry &&
      typeof entry === 'object' &&
      'callback' in entry &&
      typeof (entry as any).callback === 'function'
    ) {
      callback = (entry as any).callback;
      key = typeof (entry as any).key === 'string' ? ((entry as any).key as string) : undefined;
    }

    if (!callback) {
      continue;
    }

    if (key) {
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
    }

    try {
      await Promise.resolve(callback());
    } catch (error) {
      logError('Pending render operation failed', { key, error });
    }
  }
}

export async function processPending(
  shapes: AnyShape[],
  thumbnails: unknown[],
  full: unknown[],
): Promise<void> {
  await runPending(thumbnails);

  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent('wasm:set-objects-finished'));
  }

  await runPending(full);
  updateTextLayouts(shapes);
  requestRender();
}

export function setObject(objects: Record<string, AnyShape>, shape: AnyShape): { thumbnails: unknown[]; full: unknown[] } {
  performance.beginMeasure('set-object');

  const id = readShapeProp<ShapeId>(shape, 'id');
  const type = readShapeProp(shape, 'type');

  if (!id) {
    return { thumbnails: [], full: [] };
  }

  const parentId = readShapeProp<ShapeId>(shape, 'parentId', 'parent-id');
  const masked = readShapeProp(shape, 'maskedGroup', 'masked-group');
  const selrect = readShapeProp(shape, 'selrect');
  const constraintH = readShapeProp(shape, 'constraintsH', 'constraints-h');
  const constraintV = readShapeProp(shape, 'constraintsV', 'constraints-v');
  const clipContent = type === 'frame' ? !readShapeProp<boolean>(shape, 'showContent', 'show-content') : false;
  const rotation = readShapeProp<number>(shape, 'rotation');
  const transform = readShapeProp(shape, 'transform');
  const svgAttrs = readShapeProp<Record<string, unknown>>(shape, 'svgAttrs', 'svg-attrs');

  const baseFills = toArray<any>(readShapeProp(shape, 'fills'));
  const fillsValue =
    svgAttrs && (type === 'svg-raw' || type === 'group') && baseFills.length === 0
      ? [{ fillColor: '#000000', fillOpacity: 1 }]
      : baseFills;

  const strokes = type === 'group' ? [] : toArray<any>(readShapeProp(shape, 'strokes'));
  const children = toArray<any>(readShapeProp(shape, 'shapes'));
  const blendMode = readShapeProp(shape, 'blendMode', 'blend-mode');
  const opacity = readShapeProp<number>(shape, 'opacity');
  const hidden = readShapeProp<boolean>(shape, 'hidden');
  const content = readShapeProp(shape, 'content');
  const boolType = readShapeProp(shape, 'boolType', 'bool-type');
  const growType = readShapeProp(shape, 'growType', 'grow-type');
  const blur = readShapeProp(shape, 'blur');
  const shadows = readShapeProp<any[]>(shape, 'shadow', 'shadows');
  const corners = [
    readShapeProp<number>(shape, 'r1'),
    readShapeProp<number>(shape, 'r2'),
    readShapeProp<number>(shape, 'r3'),
    readShapeProp<number>(shape, 'r4'),
  ];

  useShape(id);
  setParentId(parentId);
  setShapeType(type);
  setShapeClipContent(clipContent);
  setShapeConstraints(constraintH, constraintV);
  setShapeRotation(rotation);
  const transformData =
    transform && typeof transform === 'object'
      ? (transform as Record<string, number>)
      : undefined;
  setShapeTransform(transformData);
  setShapeBlendMode(blendMode);
  setShapeOpacity(opacity);
  setShapeHidden(Boolean(hidden));
  setShapeChildren(children);
  setShapeCorners(corners);
  const blurData =
    blur && typeof blur === 'object' ? (blur as Record<string, unknown>) : undefined;
  setShapeBlur(blurData);

  if (type === 'group' && masked) {
    setMasked(Boolean(masked));
  }

  if (type === 'bool') {
    setShapeBoolType(boolType);
  }

  if (content && (type === 'path' || type === 'bool')) {
    if (svgAttrs && typeof svgAttrs === 'object') {
      setShapePathAttrs(svgAttrs as Record<string, unknown>);
    }
    if (content instanceof Uint8Array || content instanceof ArrayBuffer) {
      setShapePathContent(content);
    }
  }

  if (content && type === 'svg-raw') {
    setShapeSvgRawContent(getStaticMarkup(shape));
  }

  if (shadows) {
    setShapeShadows(shadows);
  }

  if (type === 'text') {
    setShapeGrowType(growType);
  }

  setShapeLayout(shape, objects);
  const selrectData =
    selrect && typeof selrect === 'object' ? (selrect as Record<string, number>) : undefined;
  setShapeSelrect(selrectData);

  const pendingThumbnails = [
    ...(type === 'text' ? setShapeTextContent(id, content) : []),
    ...(type === 'text' ? setShapeTextImages(id, content, true) : []),
    ...setShapeFills(id, fillsValue, true),
    ...setShapeStrokes(id, strokes, true),
  ];

  const pendingFull = [
    ...(type === 'text' ? setShapeTextImages(id, content, false) : []),
    ...setShapeFills(id, fillsValue, false),
    ...setShapeStrokes(id, strokes, false),
  ];

  performance.endMeasure('set-object');
  return { thumbnails: pendingThumbnails, full: pendingFull };
}

export async function setObjects(objects: Record<string, AnyShape>): Promise<void> {
  performance.beginMeasure('set-objects');
  const shapes = Object.values((objects ?? {}) as Record<string, AnyShape>);
  const pendingThumbnails: unknown[] = [];
  const pendingFull: unknown[] = [];

  for (const shape of shapes) {
    const result = setObject(objects, shape);
    pendingThumbnails.push(...(result.thumbnails ?? []));
    pendingFull.push(...(result.full ?? []));
  }

  performance.endMeasure('set-objects');
  await processPending(shapes, pendingThumbnails, pendingFull);
}

export async function processObject(shape: AnyShape): Promise<void> {
  const { thumbnails, full } = setObject({} as Record<string, AnyShape>, shape);
  await processPending([shape], thumbnails, full);
}

export function getTextDimensions(id?: ShapeId): { width: number; height: number; maxWidth: number } {
  if (id) {
    useShape(id);
  }

  const ptr = call(internalModule, '_get_text_dimensions') as number;
  const offset = mem.toOffset32(ptr);
  const heap = mem.getHeapF32();
  const width = heap[offset + 0];
  const height = heap[offset + 1];
  const maxWidth = heap[offset + 2];
  mem.free();

  return { width, height, maxWidth };
}

export function setViewBox(zoom: number, vbox: { x: number; y: number }): void {
  call(internalModule, '_set_view', zoom, -(vbox?.x ?? 0), -(vbox?.y ?? 0));
  setViewRender(getTimestamp());
}

export function setCanvasBackground(color: string): void {
  const rgba = colorSerializers.hexToU32argb(color, 1);
  call(internalModule, '_set_canvas_background', rgba);
  requestRender();
}

export function clearLayout(): void {
  call(internalModule, '_clear_shape_layout');
}

export function clearFocusMode(): void {
  call(internalModule, '_clear_focus_mode');
  requestRender();
}

export function setFocusMode(entries: ShapeId[]): void {
  if (!entries?.length) {
    return;
  }

  const size = mem.getAllocSize(entries as unknown as { length: number }, UUID_U8_SIZE);
  const heap = mem.getHeapU32();
  const offset = mem.allocToOffset32(size);
  let cursor = offset;

  for (const id of entries) {
    cursor = mem32.writeUuid(cursor, heap, ensureUuid(id));
  }

  call(internalModule, '_set_focus_mode');
  mem.free();
  requestRender();
}

type StructureModifier = {
  type: unknown;
  parent?: ShapeId | null;
  id?: ShapeId | null;
  index?: number | null;
  value?: number | null;
};

export function setStructureModifiers(entries: StructureModifier[] | null | undefined): void {
  if (!entries || entries.length === 0) {
    return;
  }

  const size = mem.getAllocSize(entries as unknown as { length: number }, 44);
  const offset = mem.allocToOffset32(size);
  const heapU32 = mem.getHeapU32();
  const heapF32 = mem.getHeapF32();
  let cursor = offset;

  for (const entry of entries) {
    cursor = mem32.writeU32(cursor, heapU32, serializers.translateStructureModifierType(entry.type));
    cursor = mem32.writeU32(cursor, heapU32, entry.index ?? 0);
    cursor = mem32.writeUuid(cursor, heapU32, ensureUuid(entry.parent ?? zero));
    cursor = mem32.writeUuid(cursor, heapU32, ensureUuid(entry.id ?? zero));
    cursor = mem32.writeF32(cursor, heapF32, entry.value ?? 0);
  }

  call(internalModule, '_set_structure_modifiers');
  mem.free();
}

export function propagateModifiers(entries: Array<[ShapeId, unknown]>, pixelPrecision: number) {
  if (!entries.length) {
    return [];
  }

  const heapF32 = mem.getHeapF32();
  const heapU32 = mem.getHeapU32();
  const size = mem.getAllocSize(entries as unknown as { length: number }, MODIFIER_U8_SIZE);
  const offset = mem.allocToOffset32(size);
  let current = offset;

  for (const [id, transform] of entries) {
    current = mem32.writeUuid(current, heapU32, ensureUuid(id));
    current = mem32.writeMatrix(current, heapF32, transform as any);
  }

  const resultPtr = call(internalModule, '_propagate_modifiers', pixelPrecision) as number;
  const resultOffset = mem.toOffset32(resultPtr);
  const length = heapU32[resultOffset];
  const maxOffset = resultOffset + 1 + length * MODIFIER_U32_SIZE;
  const result: Array<[string, unknown]> = [];

  for (let index = resultOffset + 1; index < maxOffset; index += MODIFIER_U32_SIZE) {
    result.push(deserializers.readModifierEntry(heapU32, heapF32, index));
  }

  mem.free();
  return result;
}

export function getSelectionRect(entries: ShapeId[]): unknown {
  if (!entries.length) {
    return null;
  }

  const size = mem.getAllocSize(entries as unknown as { length: number }, UUID_U8_SIZE);
  const offset = mem.allocToOffset32(size);
  const heapU32 = mem.getHeapU32();

  let current = offset;
  for (const entry of entries) {
    current = mem32.writeUuid(current, heapU32, ensureUuid(entry));
  }

  const resultPtr = call(internalModule, '_get_selection_rect') as number;
  const resultOffset = mem.toOffset32(resultPtr);
  const result = deserializers.readSelectionRect(mem.getHeapF32(), resultOffset);
  mem.free();

  return result;
}

export function showGrid(id: ShapeId): void {
  const buffer = getU32(id);
  call(internalModule, '_show_grid', buffer[0], buffer[1], buffer[2], buffer[3]);
  requestRender();
}

export function clearGrid(): void {
  call(internalModule, '_hide_grid');
  requestRender();
}

export function getGridCoords(position: { x: number; y: number }): [number, number] {
  const offsetValue = call(internalModule, '_get_grid_coords', position?.x ?? 0, position?.y ?? 0) as number;
  const heapI32 = mem.getHeapI32();
  const offset = mem.toOffset32(offsetValue);
  const row = heapI32[offset];
  const column = heapI32[offset + 1];
  mem.free();
  return [row, column];
}

export function shapeToPath(id: ShapeId): Uint32Array {
  useShape(id);
  const ptr = call(internalModule, '_current_to_path') as number;
  const offset = mem.toOffset32(ptr);
  const heap = mem.getHeapU32();
  const length = heap[offset];
  const data = mem.slice(heap, offset + 1, length * 7);
  mem.free();
  return data;
}

export function cleanModifiers(): void {
  call(internalModule, '_clean_modifiers');
}

export function setModifiers(modifiers: Array<[ShapeId, unknown]>): void {
  if (!Array.isArray(modifiers) || modifiers.length === 0) {
    return;
  }

  const offset = mem.allocToOffset32(MODIFIER_U8_SIZE * modifiers.length);
  const heapU32 = mem.getHeapU32();
  const heapF32 = mem.getHeapF32();
  let current = offset;

  for (const [id, transform] of modifiers) {
    current = mem32.writeUuid(current, heapU32, id);
    current = mem32.writeMatrix(current, heapF32, transform as any);
  }

  call(internalModule, '_set_modifiers');
  requestRender();
}

export async function initialize(
  baseObjects: Record<string, unknown>,
  zoom: number,
  vbox: { x: number; y: number },
  background: string,
): Promise<void> {
  const rgba = colorSerializers.hexToU32argb(background, 1);
  const shapes = Object.values(baseObjects ?? {});
  call(internalModule, '_set_canvas_background', rgba);
  call(internalModule, '_set_view', zoom, -(vbox?.x ?? 0), -(vbox?.y ?? 0));
  call(internalModule, '_init_shapes_pool', shapes.length);
  await setObjects((baseObjects ?? {}) as Record<string, AnyShape>);
}

function calculateBoolInternal(boolType: unknown): number {
  return call(internalModule, '_calculate_bool', serializers.translateBoolType(boolType)) as number;
}

export function calculateBool(boolType: unknown, ids: ShapeId[]): Uint32Array {
  const size = mem.getAllocSize(ids as unknown as { length: number }, UUID_U8_SIZE);
  const heap = mem.getHeapU32();
  const offset = mem.allocToOffset32(size);
  let cursor = offset;

  for (const id of [...ids].reverse()) {
    cursor = mem32.writeUuid(cursor, heap, ensureUuid(id));
  }

  const resultOffset = mem.toOffset32(calculateBoolInternal(boolType));
  const length = heap[resultOffset];
  const data = mem.slice(heap, resultOffset + 1, length * 7);
  mem.free();
  return data;
}

export function resizeViewbox(width: number, height: number): void {
  call(internalModule, '_resize_viewbox', width, height);
}

function debugFlags(): number {
  return debugEnabled('wasm-viewbox') ? 0b1 : 0;
}

export function setCanvasSize(canvas: HTMLCanvasElement): void {
  canvas.width = dpr * canvas.clientWidth;
  canvas.height = dpr * canvas.clientHeight;
}

function getBrowser(): 'firefox' | 'chrome' | 'safari' | 'edge' | 'unknown' {
  if (typeof navigator === 'undefined') {
    return 'unknown';
  }

  const userAgent = navigator.userAgent ?? '';

  if (/firefox/i.test(userAgent)) return 'firefox';
  if (/chrome/i.test(userAgent)) return 'chrome';
  if (/safari/i.test(userAgent)) return 'safari';
  if (/edge/i.test(userAgent)) return 'edge';
  return 'unknown';
}

export function initCanvasContext(canvas: HTMLCanvasElement): boolean {
  const gl = (internalModule as any).GL;
  const flags = debugFlags();
  const contextId = debugEnabled('wasm-gl-context-init-error') ? 'fail' : 'webgl2';
  const context = canvas.getContext(contextId, {
    antialias: false,
    depth: true,
    stencil: true,
    alpha: true,
    preserveDrawingBuffer: true,
  }) as (WebGL2RenderingContext | WebGLRenderingContext | null);

  if (!context) {
    return false;
  }

  const handle = gl.registerContext(context, { majorVersion: 2 });
  gl.makeContextCurrent(handle);
  if (typeof context.getExtension === 'function') {
    context.getExtension('WEBGL_debug_renderer_info');
  }

  const width = canvas.width / dpr;
  const height = canvas.height / dpr;
  call(internalModule, '_init', width, height);
  call(internalModule, '_set_render_options', flags, dpr);
  setContextInitialized(true);
  call(internalModule, '_set_browser', serializers.translateBrowser(getBrowser()));
  call(internalModule, '_set_render_options', flags, dpr);
  setCanvasSize(canvas);
  return true;
}

export function clearCanvas(): void {
  setContextInitialized(false);
  call(internalModule, '_clean_up');
}

export async function loadRenderModule(uri = '/js/render_wasm.js'): Promise<boolean> {
  try {
    const imported = await import(/* @vite-ignore */ uri);
    const factory = imported?.default;

    if (typeof factory !== 'function') {
      return false;
    }

    const instance = await factory();
    setInternalModule(instance);

    const serializersMap: Record<string, Record<string, number>> = {
      'blur-type': imported?.RawBlurType ?? {},
      'blend-mode': imported?.RawBlendMode ?? {},
      'bool-type': imported?.RawBoolType ?? {},
      'font-style': imported?.RawFontStyle ?? {},
      'flex-direction': imported?.RawFlexDirection ?? {},
      'grid-direction': imported?.RawGridDirection ?? {},
      'grow-type': imported?.RawGrowType ?? {},
      'align-items': imported?.RawAlignItems ?? {},
      'align-self': imported?.RawAlignSelf ?? {},
      'align-content': imported?.RawAlignContent ?? {},
      'justify-items': imported?.RawJustifyItems ?? {},
      'justify-content': imported?.RawJustifyContent ?? {},
      'justify-self': imported?.RawJustifySelf ?? {},
      'wrap-type': imported?.RawWrapType ?? {},
      'grid-track-type': imported?.RawGridTrackType ?? {},
      'shadow-style': imported?.RawShadowStyle ?? {},
      'stroke-style': imported?.RawStrokeStyle ?? {},
      'stroke-cap': imported?.RawStrokeCap ?? {},
      'shape-type': imported?.RawShapeType ?? {},
      'constraint-h': imported?.RawConstraintH ?? {},
      'constraint-v': imported?.RawConstraintV ?? {},
      sizing: imported?.RawSizing ?? {},
      'vertical-align': imported?.RawVerticalAlign ?? {},
      'fill-data': imported?.RawFillData ?? {},
      'text-align': imported?.RawTextAlign ?? {},
      'text-direction': imported?.RawTextDirection ?? {},
      'text-decoration': imported?.RawTextDecoration ?? {},
      'text-transform': imported?.RawTextTransform ?? {},
      'segment-data': imported?.RawSegmentData ?? {},
      'stroke-linecap': imported?.RawStrokeLineCap ?? {},
      'stroke-linejoin': imported?.RawStrokeLineJoin ?? {},
      'fill-rule': imported?.RawFillRule ?? {},
    };

    setSerializers(serializersMap);
    return true;
  } catch (error) {
    logError('Could not load render wasm module', { error });
    return false;
  }
}

