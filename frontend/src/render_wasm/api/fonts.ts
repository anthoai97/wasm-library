import { zero, zeroUuid, getU32, ensureUuid } from '../uuid';
import { call } from '../helpers';
import { internalModule } from '../wasm';

export type FontSpec = {
  fontId: string;
  fontVariantId?: string;
  weight?: number | string;
  style?: number;
  isEmoji?: boolean;
  isFallback?: boolean;
};

export function updateTextLayout(id: string): void {
  const buffer = getU32(id);
  call(
    internalModule,
    '_update_shape_text_layout_for',
    buffer[0],
    buffer[1],
    buffer[2],
    buffer[3],
  );
}

export function serializeFontStyle(fontStyle: string): number {
  switch (fontStyle) {
    case 'italic':
      return 1;
    case 'normal':
    case 'regular':
    default:
      return 0;
  }
}

export function normalizeFontId(fontId: string): string {
  try {
    if (fontId?.startsWith('gfont-')) {
      const candidate = fontId.slice('gfont-'.length);
      return ensureUuid(candidate);
    }

    const separator = fontId?.indexOf('-') ?? -1;
    if (separator === -1) {
      return zeroUuid;
    }

    const suffix = fontId.slice(separator + 1);
    if (!suffix) {
      return zeroUuid;
    }

    return ensureUuid(suffix);
  } catch {
    return zeroUuid;
  }
}

export function serializeFontWeight(fontWeight: unknown): number {
  if (typeof fontWeight === 'number') {
    return fontWeight;
  }

  const weightStr = String(fontWeight ?? '');

  if (/^\d+$/.test(weightStr)) {
    return Number(weightStr);
  }

  if (weightStr.includes('black')) return 900;
  if (weightStr.includes('extrabold')) return 800;
  if (weightStr.includes('bold')) return 700;
  if (weightStr.includes('semibold')) return 600;
  if (weightStr.includes('medium')) return 500;
  if (weightStr.includes('regular')) return 400;
  if (weightStr.includes('light')) return 300;
  if (weightStr.includes('extralight')) return 200;
  if (weightStr.includes('thin')) return 100;

  return 400;
}

export function storeFont(_shapeId: string, _font: FontSpec): null {
  // TODO: Implement font fetching & storage when font infrastructure is available.
  return null;
}

export function storeFonts(shapeId: string, fonts: FontSpec[]): unknown[] {
  return fonts
    .map((font) => storeFont(shapeId, font))
    .filter((result): result is Exclude<typeof result, null> => result !== null);
}

export function addEmojiFont(fonts: FontSpec[]): FontSpec[] {
  return [
    ...fonts,
    {
      fontId: 'gfont-noto-color-emoji',
      fontVariantId: 'regular',
      style: serializeFontStyle('normal'),
      weight: 400,
      isEmoji: true,
    },
  ];
}

const notoFonts: Record<string, FontSpec> = {
  'japanese': { fontId: 'gfont-noto-sans-jp', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'chinese': { fontId: 'gfont-noto-sans-sc', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'korean': { fontId: 'gfont-noto-sans-kr', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'arabic': { fontId: 'gfont-noto-sans-arabic', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'cyrillic': { fontId: 'gfont-noto-sans-cyrillic', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'greek': { fontId: 'gfont-noto-sans-greek', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'hebrew': { fontId: 'gfont-noto-sans-hebrew', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'thai': { fontId: 'gfont-noto-sans-thai', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'devanagari': { fontId: 'gfont-noto-sans-devanagari', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'tamil': { fontId: 'gfont-noto-sans-tamil', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'latin-ext': { fontId: 'gfont-noto-sans', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'vietnamese': { fontId: 'gfont-noto-sans', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'armenian': { fontId: 'gfont-noto-sans-armenian', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'bengali': { fontId: 'gfont-noto-sans-bengali', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'cherokee': { fontId: 'gfont-noto-sans-cherokee', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'ethiopic': { fontId: 'gfont-noto-sans-ethiopic', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'georgian': { fontId: 'gfont-noto-sans-georgian', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'gujarati': { fontId: 'gfont-noto-sans-gujarati', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'gurmukhi': { fontId: 'gfont-noto-sans-gurmukhi', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'khmer': { fontId: 'gfont-noto-sans-khmer', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'lao': { fontId: 'gfont-noto-sans-lao', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'malayalam': { fontId: 'gfont-noto-sans-malayalam', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'myanmar': { fontId: 'gfont-noto-sans-myanmar', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'sinhala': { fontId: 'gfont-noto-sans-sinhala', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'telugu': { fontId: 'gfont-noto-sans-telugu', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'tibetan': { fontId: 'gfont-noto-sans-tibetan', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'javanese': { fontId: 'gfont-noto-sans-javanese', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'kannada': { fontId: 'gfont-noto-sans-kannada', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'oriya': { fontId: 'gfont-noto-sans-oriya', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'mongolian': { fontId: 'gfont-noto-sans-mongolian', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'syriac': { fontId: 'gfont-noto-sans-syriac', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'tifinagh': { fontId: 'gfont-noto-sans-tifinagh', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'coptic': { fontId: 'gfont-noto-sans-coptic', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'ol-chiki': { fontId: 'gfont-noto-sans-ol-chiki', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'vai': { fontId: 'gfont-noto-sans-vai', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'shavian': { fontId: 'gfont-noto-sans-shavian', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'osmanya': { fontId: 'gfont-noto-sans-osmanya', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'runic': { fontId: 'gfont-noto-sans-runic', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'old-italic': { fontId: 'gfont-noto-sans-old-italic', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'brahmi': { fontId: 'gfont-noto-sans-brahmi', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'modi': { fontId: 'gfont-noto-sans-modi', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'sora-sompeng': { fontId: 'gfont-noto-sans-sora-sompeng', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'bamum': { fontId: 'gfont-noto-sans-bamum', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'meroitic': { fontId: 'gfont-noto-sans-meroitic', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'symbols': { fontId: 'gfont-noto-sans-symbols', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'symbols-2': { fontId: 'gfont-noto-sans-symbols-2', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
  'music': { fontId: 'gfont-noto-music', fontVariantId: 'regular', style: 0, weight: 400, isFallback: true },
};

export function addNotoFonts(fonts: FontSpec[], languages: Iterable<string>): FontSpec[] {
  const result = [...fonts];
  for (const lang of languages) {
    const font = notoFonts[lang];
    if (font) {
      result.push(font);
    }
  }
  return result;
}

