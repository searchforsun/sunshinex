/**
 * Markdown 链接/图片目标预处理（渲染前，代码围栏/行内代码不动）：
 * ① Windows 路径反斜杠编码为 %5C（CommonMark 把 `\.` 等当转义会吞反斜杠，如 D:\a\.agents\b 404）；
 * ② 非 web 的路径/实体目标内未编码的空格与括号编码为 %20/%28/%29（模型常直接写
 *    `[报告](D:/My Project/a.md)` / `[目录](src/my dir/)`，CommonMark 因空格/不配对括号
 *    不认链接，整段 `[label](target)` 原文外露——渲染前归一后正常成文件/目录/实体芯片）。
 * 解析后经 safeDecodeHref 还原可见名与点击目标；可选链接 title 原样保留。
 */

function encodeBackslashes(dest: string): string {
  return dest.includes('\\') ? dest.replace(/\\/g, '%5C') : dest;
}

/** 路径形态非 web 目标：含盘符/斜杠/反斜杠/实体协议前缀（防误伤普通 `[x](hello world)` 文本） */
function isPathLikeDestination(dest: string): boolean {
  const d = dest.trim();
  if (d === '' || /^(?:https?:|mailto:|data:|#)/i.test(d)) return false;
  return /^(?:session|remote|sunx|channel|group|subagent|bgsub|member|team|board|bg|skill|cmd):/i.test(d)
    || /[\\/]/.test(d)
    || /^[A-Za-z]:/.test(d);
}

/** 路径目标整体编码：反斜杠 + 空白 + 括号（不配对括号会截断 CommonMark 目标） */
function encodePathDestination(dest: string): string {
  return dest
    .replace(/\\/g, '%5C')
    .replace(/ /g, '%20')
    .replace(/\t/g, '%09')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
}

/** 在 line[k..] 找与 `](` 配对的 `)`（跳过转义字符；括号深度配对，不跨行） */
function findLinkClose(line: string, k: number): number {
  let depth = 1;
  let e = k;
  while (e < line.length) {
    const c = line[e]!;
    if (c === '\\') {
      e += Math.min(2, line.length - e);
      continue;
    }
    if (c === '(') depth += 1;
    else if (c === ')') {
      depth -= 1;
      if (depth === 0) return e;
    }
    e += 1;
  }
  return -1;
}

/** 在目标串找首个未转义空白位置（标题分隔点） */
function firstUnescapedSpace(text: string): number {
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === '\\') {
      i += 1;
      continue;
    }
    if (c === ' ' || c === '\t') return i;
  }
  return -1;
}

function processInline(line: string, codeTick: { run: string }): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (codeTick.run !== '') {
      const tick = codeTick.run;
      const idx = line.indexOf(tick, i);
      if (idx < 0) {
        out += line.slice(i);
        break;
      }
      out += line.slice(i, idx + tick.length);
      i = idx + tick.length;
      codeTick.run = '';
      continue;
    }
    const ch = line[i]!;
    if (ch === '`') {
      let n = 1;
      while (line[i + n] === '`') n += 1;
      const run = '`'.repeat(n);
      codeTick.run = run;
      out += run;
      i += n;
      continue;
    }
    if (ch === ']' && line[i + 1] === '(') {
      out += '](';
      i += 2;
      // 跳过起始空白（沿用既有形态：原样保留）
      let k = i;
      while (line[k] === ' ' || line[k] === '\t') {
        out += line[k];
        k += 1;
      }
      if (line[k] === '<') {
        out += '<';
        k += 1;
        let e = k;
        while (e < line.length && line[e] !== '>') e += 1;
        out += encodeBackslashes(line.slice(k, e));
        if (line[e] === '>') {
          out += '>';
          e += 1;
        }
        i = e;
        continue;
      }
      const close = findLinkClose(line, k);
      if (close < 0) {
        // 未闭合目标：仍保护反斜杠（CommonMark 转义吞路径）
        let e = k;
        let depth = 1;
        while (e < line.length) {
          const c = line[e]!;
          if (c === '\\') {
            e += Math.min(2, line.length - e);
            continue;
          }
          if (c === '(') depth += 1;
          else if (c === ')') {
            depth -= 1;
            if (depth === 0) break;
          } else if (c === ' ' || c === '\t') {
            break;
          }
          e += 1;
        }
        out += encodeBackslashes(line.slice(k, e));
        i = e;
        continue;
      }
      const inner = line.slice(k, close);
      // 末尾引号/括号标题：先切出 title，剩余整段作为目标（容忍目标内空格）
      const titleM = /[ 	]+("[^"]*"|'[^']*'|\([^)]*\))$/.exec(inner);
      if (titleM !== null) {
        const dest = inner.slice(0, titleM.index);
        const title = inner.slice(titleM.index);
        out += (isPathLikeDestination(dest) ? encodePathDestination(dest) : encodeBackslashes(dest)) + title;
        i = close;
        continue;
      }
      const ws = firstUnescapedSpace(inner);
      if (ws < 0) {
        const pathish = isPathLikeDestination(inner);
        out += pathish ? encodePathDestination(inner) : encodeBackslashes(inner);
      } else {
        const rest = inner.slice(ws);
        const restTrim = rest.trimStart();
        const dest = inner.slice(0, ws);
        const titleLike = restTrim.startsWith('"') || restTrim.startsWith("'") || restTrim.startsWith('(');
        if (!titleLike && restTrim !== '' && isPathLikeDestination(inner)) {
          // 非 title 的空白（模型直写带空格路径/目录）：整段当目标编码
          out += encodePathDestination(inner);
        } else {
          out += encodeBackslashes(dest) + rest;
        }
      }
      i = close;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** 预处理整段 Markdown：围栏代码块外，归一内联链接/图片目标与引用定义目标 */
export function normalizeMarkdownLinkPaths(md: string): string {
  if (!md.includes('](') && !/^\s*\[[^\]]+\]:/m.test(md)) return md;
  const lines = md.split('\n');
  const out: string[] = [];
  let fence: string | null = null;
  const codeTick = { run: '' };
  for (const line of lines) {
    const fm = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fm !== null) {
      const marker = fm[1]![0]!;
      const len = fm[1]!.length;
      if (fence === null) {
        fence = marker.repeat(len);
        out.push(line);
        continue;
      }
      if (fence[0] === marker && len >= fence.length) {
        fence = null;
        out.push(line);
        continue;
      }
    }
    if (fence !== null) {
      out.push(line);
      continue;
    }
    if (codeTick.run === '') {
      // 引用式链接定义：[id]: 目标
      const ref = /^(\s*\[[^\]]+\]:\s*)(<[^>]*>|\S+)(.*)$/.exec(line);
      if (ref !== null) {
        const target = ref[2]!;
        const encoded = target.startsWith('<')
          ? (target.includes('\\') ? `<${encodeBackslashes(target.slice(1, -1))}>` : target)
          : (target.includes('\\') || isPathLikeDestination(target) ? encodePathDestination(target) : target);
        if (encoded !== target) {
          out.push(`${ref[1]}${encoded}${ref[3]}`);
          continue;
        }
      }
    }
    out.push(processInline(line, codeTick));
  }
  return out.join('\n');
}
