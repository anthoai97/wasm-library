import { call } from '../helpers';
import * as mem from '../mem';
import { internalModule } from '../wasm';
import * as serializers from '../serializers';
import { MAX_FILLS, FILL_U8_SIZE, writeSolidFill, writeGradientFill, writeImageFill } from '../types/fills_impl';
import { serializeFontWeight, serializeFontStyle, normalizeFontId } from './fonts';
import { hash } from '../common/data';
import { ensureUuid, isUuid, zero } from '../uuid';

const PARAGRAPH_ATTR_U8_SIZE = 12;
const SPAN_ATTR_U8_SIZE = 64;
const MAX_TEXT_FILLS = MAX_FILLS;

const textEncoder = new TextEncoder();

function readValue<T>(source: any, ...keys: string[]): T | undefined {
  if (!source) return undefined;
  for (const key of keys) {
    if (key in source) {
      return source[key] as T;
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

type FillInput = Record<string, unknown>;

export type SpanInput = {
  text?: string;
  fills?: FillInput[];
  fontStyle?: string;
  fontSize?: number;
  lineHeight?: number;
  letterSpacing?: number;
  fontWeight?: unknown;
  fontId?: string;
  fontFamily?: string;
  fontVariantId?: string;
  textDecoration?: unknown;
  textTransform?: unknown;
  textDirection?: unknown;
};

export type ParagraphInput = {
  textAlign?: unknown;
  textDirection?: unknown;
  textDecoration?: unknown;
  textTransform?: unknown;
  lineHeight?: number;
  letterSpacing?: number;
  fontSize?: number;
  fontWeight?: unknown;
};

function encodeText(text: string): Uint8Array {
  return textEncoder.encode(text ?? '');
}

function getFillColor(fill: FillInput): string | undefined {
  return readValue<string>(fill, 'fillColor', 'fill-color');
}

function getFillOpacity(fill: FillInput): number | undefined {
  return readValue<number>(fill, 'fillOpacity', 'fill-opacity');
}

function getFillGradient(fill: FillInput): Record<string, unknown> | undefined {
  return readValue<Record<string, unknown>>(fill, 'fillColorGradient', 'fill-color-gradient');
}

function getFillImage(fill: FillInput): Record<string, unknown> | undefined {
  return readValue<Record<string, unknown>>(fill, 'fillImage', 'fill-image');
}

function writeSpanFills(offset: number, view: DataView, fills: FillInput[]): number {
  let current = offset;

  for (const fill of fills) {
    const opacity = getFillOpacity(fill) ?? 1;
    const color = getFillColor(fill);
    const gradient = getFillGradient(fill);
    const image = getFillImage(fill);

    if (color) {
      current = writeSolidFill(current, view, opacity, color);
    } else if (gradient) {
      current = writeGradientFill(current, view, opacity, {
        type: (gradient.type as 'linear' | 'radial') ?? 'linear',
        startX: (gradient.startX as number) ?? (gradient['start-x'] as number) ?? 0,
        startY: (gradient.startY as number) ?? (gradient['start-y'] as number) ?? 0,
        endX: (gradient.endX as number) ?? (gradient['end-x'] as number) ?? 0,
        endY: (gradient.endY as number) ?? (gradient['end-y'] as number) ?? 0,
        width: (gradient.width as number) ?? 0,
        stops: Array.isArray(gradient.stops)
          ? gradient.stops.map((stop: any) => ({
              color: stop?.color ?? stop?.['color'] ?? '#000000',
              opacity: stop?.opacity ?? stop?.['opacity'] ?? 1,
              offset: stop?.offset ?? stop?.['offset'] ?? 0,
            }))
          : [],
      });
    } else if (image) {
      current = writeImageFill(current, view, opacity, {
        id: image.id,
        width: (image.width as number) ?? 0,
        height: (image.height as number) ?? 0,
        keepAspectRatio: Boolean(image.keepAspectRatio ?? image['keep-aspect-ratio']),
      });
    }
  }

  const padding = Math.max(0, MAX_TEXT_FILLS - fills.length);
  return current + padding * FILL_U8_SIZE;
}

function writeParagraph(offset: number, view: DataView, paragraph: ParagraphInput): number {
  const textAlign = serializers.translateTextAlign(readValue(paragraph, 'textAlign', 'text-align'));
  const textDirection = serializers.translateTextDirection(readValue(paragraph, 'textDirection', 'text-direction'));
  const textDecoration = serializers.translateTextDecoration(readValue(paragraph, 'textDecoration', 'text-decoration'));
  const textTransform = serializers.translateTextTransform(readValue(paragraph, 'textTransform', 'text-transform'));
  const lineHeight = readValue<number>(paragraph, 'lineHeight', 'line-height') ?? 1.2;
  const letterSpacing = readValue<number>(paragraph, 'letterSpacing', 'letter-spacing') ?? 0;

  let current = offset;
  current = mem.writeU8(current, view, textAlign);
  current = mem.writeU8(current, view, textDirection);
  current = mem.writeU8(current, view, textDecoration);
  current = mem.writeU8(current, view, textTransform);
  current = mem.writeF32(current, view, lineHeight);
  current = mem.writeF32(current, view, letterSpacing);

  return mem.assertWritten(current, offset, PARAGRAPH_ATTR_U8_SIZE);
}

function writeSpans(
  offset: number,
  view: DataView,
  spans: SpanInput[],
  paragraph: ParagraphInput,
): number {
  const paragraphFontSize = readValue<number>(paragraph, 'fontSize', 'font-size');
  const paragraphFontWeight = serializeFontWeight(readValue(paragraph, 'fontWeight', 'font-weight') ?? 400);
  const paragraphLineHeight = readValue<number>(paragraph, 'lineHeight', 'line-height') ?? 1.2;

  return spans.reduce((currentOffset, span) => {
    const fontStyle = serializeFontStyle(readValue(span, 'fontStyle', 'font-style') ?? 'normal');
    const fontSize = readValue<number>(span, 'fontSize', 'font-size') ?? paragraphFontSize ?? 16;
    const lineHeight = readValue<number>(span, 'lineHeight', 'line-height') ?? paragraphLineHeight;
    const letterSpacing = readValue<number>(span, 'letterSpacing', 'letter-spacing') ?? 0;
    const fontWeight = serializeFontWeight(readValue(span, 'fontWeight', 'font-weight') ?? paragraphFontWeight);
    const fontId = normalizeFontId(readValue(span, 'fontId', 'font-id') ?? 'sourcesanspro');
    const fontFamily = hash(readValue(span, 'fontFamily', 'font-family') ?? 'sourcesanspro');
    const fontVariantIdValue = readValue(span, 'fontVariantId', 'font-variant-id');
    const fontVariantId = fontVariantIdValue && isUuid(fontVariantIdValue) ? ensureUuid(fontVariantIdValue) : zero;

    const textBuffer = encodeText(readValue(span, 'text', ':text', 'value') ?? '');
    const textLength = mem.size(textBuffer);

    const fills = toArray<FillInput>(readValue(span, 'fills') ?? span.fills).slice(0, MAX_TEXT_FILLS);
    const textDecoration =
      serializers.translateTextDecoration(readValue(span, 'textDecoration', 'text-decoration')) ??
      serializers.translateTextDecoration(readValue(paragraph, 'textDecoration', 'text-decoration')) ??
      serializers.translateTextDecoration('none');

    const textTransform =
      serializers.translateTextTransform(readValue(span, 'textTransform', 'text-transform')) ??
      serializers.translateTextTransform(readValue(paragraph, 'textTransform', 'text-transform')) ??
      serializers.translateTextTransform('none');

    const textDirection =
      serializers.translateTextDirection(readValue(span, 'textDirection', 'text-direction')) ??
      serializers.translateTextDirection(readValue(paragraph, 'textDirection', 'text-direction')) ??
      serializers.translateTextDirection('ltr');

    let cursor = currentOffset;
    cursor = mem.writeU8(cursor, view, fontStyle);
    cursor = mem.writeU8(cursor, view, textDecoration);
    cursor = mem.writeU8(cursor, view, textTransform);
    cursor = mem.writeU8(cursor, view, textDirection);
    cursor = mem.writeF32(cursor, view, fontSize);
    cursor = mem.writeF32(cursor, view, lineHeight);
    cursor = mem.writeF32(cursor, view, letterSpacing);
    cursor = mem.writeU32(cursor, view, fontWeight);
    cursor = mem.writeUuid(cursor, view, fontId);
    cursor = mem.writeI32(cursor, view, fontFamily);
    cursor = mem.writeUuid(cursor, view, fontVariantId);
    cursor = mem.writeI32(cursor, view, textLength);
    cursor = mem.writeI32(cursor, view, fills.length);
    cursor = mem.assertWritten(cursor, currentOffset, SPAN_ATTR_U8_SIZE);
    cursor = writeSpanFills(cursor, view, fills);

    return cursor;
  }, offset);
}

export function writeShapeText(spans: SpanInput[], paragraph: ParagraphInput, text: string): void {
  const numSpans = spans.length;
  const fillsSize = FILL_U8_SIZE * MAX_TEXT_FILLS;
  const metadataSize = PARAGRAPH_ATTR_U8_SIZE + numSpans * (SPAN_ATTR_U8_SIZE + fillsSize);

  const textBuffer = encodeText(text);
  const textSize = mem.size(textBuffer);

  const totalSize = 4 + metadataSize + textSize;
  const heap = mem.getHeapU8();
  const view = mem.getDataView();
  let offset = mem.alloc(totalSize);

  offset = mem.writeU32(offset, view, numSpans);
  offset = writeParagraph(offset, view, paragraph);
  offset = writeSpans(offset, view, spans, paragraph);
  offset = mem.writeBuffer(offset, heap, textBuffer);

  call(internalModule, '_set_shape_text_content');
}

const emojiPattern =
  /(?:\uD83C[\uDDE6-\uDDFF]\uD83C[\uDDE6-\uDDFF])|(?:\uD83C[\uDF00-\uDFFF]|\uD83D[\uDC00-\uDEFF])|(?:\uD83E[\uDD00-\uDDFF])|(?:\uD83D[\uDE80-\uDEFF]|\uD83E[\uDC00-\uDCFF])|(?:\uD83E[\uDE70-\uDEFF])|[\u2600-\u26FF\u2700-\u27BF\u2300-\u23FF\u2B00-\u2BFF]/;

const unicodeRanges: Record<string, RegExp> = {
  'japanese': /[\u3040-\u30FF\u31F0-\u31FF\uFF66-\uFF9F]/,
  'chinese': /[\u4E00-\u9FFF\u3400-\u4DBF]/,
  'korean': /[\uAC00-\uD7AF]/,
  'arabic': /[\u0600-\u06FF\u0750-\u077F\u0870-\u089F\u08A0-\u08FF]/,
  'cyrillic': /[\u0400-\u04FF\u0500-\u052F\u2DE0-\u2DFF\uA640-\uA69F]/,
  'greek': /[\u0370-\u03FF\u1F00-\u1FFF]/,
  'hebrew': /[\u0590-\u05FF\uFB1D-\uFB4F]/,
  'thai': /[\u0E00-\u0E7F]/,
  'devanagari': /[\u0900-\u097F\uA8E0-\uA8FF]/,
  'tamil': /[\u0B80-\u0BFF]/,
  'latin-ext': /[\u0100-\u017F\u0180-\u024F]/,
  'vietnamese': /[\u1EA0-\u1EF9]/,
  'armenian': /[\u0530-\u058F\uFB13-\uFB17]/,
  'bengali': /[\u0980-\u09FF]/,
  'cherokee': /[\u13A0-\u13FF]/,
  'ethiopic': /[\u1200-\u137F]/,
  'georgian': /[\u10A0-\u10FF]/,
  'gujarati': /[\u0A80-\u0AFF]/,
  'gurmukhi': /[\u0A00-\u0A7F]/,
  'khmer': /[\u1780-\u17FF\u19E0-\u19FF]/,
  'lao': /[\u0E80-\u0EFF]/,
  'malayalam': /[\u0D00-\u0D7F]/,
  'myanmar': /[\u1000-\u109F\uAA60-\uAA7F]/,
  'sinhala': /[\u0D80-\u0DFF]/,
  'telugu': /[\u0C00-\u0C7F]/,
  'tibetan': /[\u0F00-\u0FFF]/,
  'javanese': /[\uA980-\uA9DF]/,
  'kannada': /[\u0C80-\u0CFF]/,
  'oriya': /[\u0B00-\u0B7F]/,
  'mongolian': /[\u1800-\u18AF]/,
  'syriac': /[\u0700-\u074F]/,
  'tifinagh': /[\u2D30-\u2D7F]/,
  'coptic': /[\u2C80-\u2CFF]/,
  'ol-chiki': /[\u1C50-\u1C7F]/,
  'vai': /[\uA500-\uA63F]/,
  'shavian': /[\u10450-\u1047F]/,
  'osmanya': /[\u10480-\u104AF]/,
  'runic': /[\u16A0-\u16FF]/,
  'old-italic': /[\u10300-\u1032F]/,
  'brahmi': /[\u11000-\u1107F]/,
  'modi': /[\u11600-\u1165F]/,
  'sora-sompeng': /[\u110D0-\u110FF]/,
  'bamum': /[\uA6A0-\uA6FF]/,
  'meroitic': /[\u10980-\u1099F]/,
  'symbols': /[\u2190-\u21FF\u2200-\u22FF\u2300-\u23FF\u25A0-\u25FF\u2600-\u26FF\u2700-\u27BF\u2B00-\u2BFF]/,
  'symbols-2': /[\u2190-\u21FF\u2200-\u22FF\u2300-\u23FF\u25A0-\u25FF\u2600-\u26FF\u2700-\u27BF\u2B00-\u2BFF]/,
  'music': /[\u2669-\u267B\u1D100-\u1D1FF]/,
};

export function containsEmoji(text: string): boolean {
  return emojiPattern.test(text);
}

export function collectUsedLanguages(
  used: Set<string>,
  text: string,
): Set<string> {
  const result = new Set(used);

  for (const [language, pattern] of Object.entries(unicodeRanges)) {
    if (!result.has(language) && pattern.test(text)) {
      result.add(language);
    }
  }

  return result;
}

