export interface ImageResolverOptions {
  thumbnail: boolean;
}

export type RenderWasmConfig = {
  resolveImageUrl?: (imageId: string, options: ImageResolverOptions) => string | null;
};

let currentConfig: RenderWasmConfig = {};

export function configureRenderWasm(config: RenderWasmConfig): void {
  currentConfig = { ...currentConfig, ...config };
}

export function resolveImageUrl(imageId: string, options: ImageResolverOptions): string | null {
  if (currentConfig.resolveImageUrl) {
    return currentConfig.resolveImageUrl(imageId, options);
  }

  if (typeof imageId === 'string' && /^https?:\/\//.test(imageId)) {
    return imageId;
  }

  return null;
}

