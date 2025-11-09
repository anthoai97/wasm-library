export let internalFrameId: number | null = null;
export let internalModule: Record<string, unknown> = {};
export let serializers: Record<string, Record<string, number>> = {};
export let contextInitialized = false;

export function setInternalModule(module: Record<string, unknown>): void {
  internalModule = module;
}

export function setSerializers(dictionary: Record<string, Record<string, number>>): void {
  serializers = dictionary;
}

export function setContextInitialized(value: boolean): void {
  contextInitialized = value;
}

export function setInternalFrameId(value: number | null): void {
  internalFrameId = value;
}

