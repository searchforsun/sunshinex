export function emitJson(obj: unknown): void {
  console.log(JSON.stringify(obj, null, 2));
}
export function emitError(code: string, error: string, json: boolean, warnings?: string[]): number {
  if (json) emitJson({ ok: false, code, error, ...(warnings !== undefined && warnings.length > 0 ? { warnings } : {}) });
  else console.error(`error: ${error}`);
  return 1;
}
