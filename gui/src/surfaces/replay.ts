import type { SurfaceManager } from './manager';

export interface A2uiFenceSource {
  offset: number;
  code: string;
}

const FENCE_LINE = /^( {0,3})(`{3,}|~{3,})(.*)$/;

/** 从 markdown 原文提取全部 a2ui 围栏（含未闭合尾围栏），offset=围栏起始绝对偏移。 */
export function extractA2uiFences(md: string): A2uiFenceSource[] {
  const normalized = md.replace(/\r\n?/g, '\n');
  const out: A2uiFenceSource[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceIndent = 0;
  let fenceStart = 0;
  let codeLines: string[] = [];
  let offset = 0;
  for (const rawLine of normalized.split('\n')) {
    const m = FENCE_LINE.exec(rawLine);
    if (!inFence) {
      if (m !== null) {
        const rest = (m[3] ?? '').trim();
        const lang = rest.split(/\s+/, 1)[0]?.toLowerCase() ?? '';
        if (lang === 'a2ui') {
          inFence = true;
          fenceChar = m[2]![0]!;
          fenceLen = m[2]!.length;
          fenceIndent = m[1]!.length;
          fenceStart = offset;
          codeLines = [];
        }
      }
    } else if (m !== null && m[2]![0] === fenceChar && m[2]!.length >= fenceLen && (m[3] ?? '').trim() === '') {
      out.push({ offset: fenceStart, code: codeLines.join('\n') });
      inFence = false;
    } else {
      codeLines.push(fenceIndent > 0 ? rawLine.replace(new RegExp(`^ {0,${fenceIndent}}`), '') : rawLine);
    }
    offset += rawLine.length + 1;
  }
  if (inFence) out.push({ offset: fenceStart, code: codeLines.join('\n') });
  return out;
}

/** 按转录顺序重放非流式条目的 a2ui 围栏（同源 feedBlock 幂等：已处理块不重复应用）。 */
export function replaySurfaceTranscript(
  entries: ReadonlyArray<{ key: string; md: string; streaming?: boolean }>,
  manager: SurfaceManager,
): void {
  for (const entry of entries) {
    if (entry.streaming === true || !entry.md.includes('```') && !entry.md.includes('~~~')) continue;
    for (const fence of extractA2uiFences(entry.md)) {
      manager.feedBlock(`${entry.key}:p${fence.offset}`, entry.key, fence.code, false);
    }
  }
}
