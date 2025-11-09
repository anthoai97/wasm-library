export function error(message: string, context?: Record<string, unknown>): void {
  if (context) {
    console.error(message, context);
  } else {
    console.error(message);
  }
}

export function info(message: string, context?: Record<string, unknown>): void {
  if (context) {
    console.info(message, context);
  } else {
    console.info(message);
  }
}

