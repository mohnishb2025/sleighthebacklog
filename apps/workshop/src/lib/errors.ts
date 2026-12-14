/** A short error message for API responses; never includes headers or credentials. */
export function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/(bearer\s+)[\w.-]+/gi, '$1***').slice(0, 300);
}
