/**
 * Helper utilities for interacting with exported functions from the WASM module.
 */

type WasmModule = Record<string, unknown>;

export function call<TArgs extends unknown[], TResult>(
  moduleRef: WasmModule | null | undefined,
  fnName: string,
  ...params: TArgs
): TResult {
  if (!moduleRef) {
    throw new Error(`WASM module is not available when calling ${fnName}.`);
  }

  const fn = moduleRef[fnName];

  if (typeof fn !== 'function') {
    throw new Error(`WASM module function ${fnName} is not defined or not callable.`);
  }

  return (fn as (...args: TArgs) => TResult)(...params);
}

