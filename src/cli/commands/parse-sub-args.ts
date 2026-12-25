export interface SubArgSchema { value?: readonly string[]; multi?: readonly string[]; bool?: readonly string[] }
export interface ParsedSubArgs { positional: string[]; flags: Record<string, string | boolean | string[]>; bad: boolean }
export function parseSubArgs(args: string[], schema: SubArgSchema): ParsedSubArgs {
  const value = new Set(schema.value ?? []);
  const multi = new Set(schema.multi ?? []);
  const bool = new Set(schema.bool ?? []);
  const positional: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};
  let bad = false;
  const takeValue = (eqVal: string | undefined, i: number): { val?: string; next: number } => {
    if (eqVal !== undefined) return { val: eqVal, next: i };
    const n = args[i + 1];
    if (n === undefined || n.startsWith('--')) { bad = true; return { next: i }; }
    return { val: n, next: i + 1 };
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith('--')) { positional.push(a); continue; }
    const eq = a.indexOf('=');
    const key = eq === -1 ? a.slice(2) : a.slice(2, eq);
    const eqVal = eq === -1 ? undefined : a.slice(eq + 1);
    if (bool.has(key)) {
      if (eqVal !== undefined) { bad = true; continue; }
      flags[key] = true;
      continue;
    }
    if (value.has(key)) {
      const r = takeValue(eqVal, i);
      i = r.next;
      if (r.val !== undefined) flags[key] = r.val;
      continue;
    }
    if (multi.has(key)) {
      const r = takeValue(eqVal, i);
      i = r.next;
      if (r.val !== undefined) {
        const cur = flags[key];
        flags[key] = [...(Array.isArray(cur) ? cur : []), r.val];
      }
      continue;
    }
    bad = true;
  }
  return { positional, flags, bad };
}
