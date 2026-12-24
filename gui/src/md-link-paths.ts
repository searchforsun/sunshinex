/**
 * Markdown 链接/图片目标中的 Windows 路径反斜杠保护：
 * CommonMark 把 `\.` 等反斜杠+标点当转义，`D:\a\.agents\b` 解析后会丢 `\.` 的反斜杠，
 * 导致 Windows 绝对路径 404。渲染前把链接目标里的 `\` 编码为 `%5C`，解析后经
 * safeDecodeHref 还原为原反斜杠路径；不改代码围栏/行内代码内的文本。
 */

function encodeBackslashes(dest: string): string {
  return dest.includes('\\') ? dest.replace(/\\/g, '%5C') : dest;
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
      // 跳过起始空白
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
      // 无括号包裹的目标：读到空白/不配对 `)` 为止；`\x` 视为目标内成对字符
      let e = k;
      let depth = 1;
      while (e < line.length) {
        const c = line[e]!;
        if (c === '\\') {
          e += Math.min(2, line.length - e);
          continue;
        }
        if (c === '(') {
          depth += 1;
        } else if (c === ')') {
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
    out += ch;
    i += 1;
  }
  return out;
}

/** 预处理整段 Markdown：围栏代码块外，编码内联链接/图片目标与引用定义目标中的反斜杠 */
export function normalizeMarkdownLinkPaths(md: string): string {
  if (!md.includes('\\') || !md.includes('](')) {
    // 仍可能有引用定义 `[id]: path`
    if (!md.includes('\\') || !/^\s*\[[^\]]+\]:/m.test(md)) return md;
  }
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
      if (ref !== null && ref[2]!.includes('\\')) {
        const target = ref[2]!;
        const encoded = target.startsWith('<')
          ? `<${encodeBackslashes(target.slice(1, -1))}>`
          : encodeBackslashes(target);
        out.push(`${ref[1]}${encoded}${ref[3]}`);
        continue;
      }
    }
    out.push(processInline(line, codeTick));
  }
  return out.join('\n');
}
