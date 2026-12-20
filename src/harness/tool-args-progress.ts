/**
 * 生成期工具入参进度解析（呈现面瞬态旁路：零链面、零 journal、前缀缓存零影响）。
 *
 * write/edit 的大字符串字段（content/newString）在流式生成期逐片到达，语义面要等 arguments
 * JSON 完整闭合才能 parse——本模块在**原始 args 串**上做转义态感知的增量扫描，提取目标字段的
 * 在途行数与 path 字段的闭包值，进度展示不等闭合。节流与发射在 reactor 侧；本模块纯函数零状态。
 */

/** 进度承载工具 → 大字符串字段名（工具参数声明化 schema 的 camelCase 键） */
const PROGRESS_FIELD_OF: Record<string, string> = { write: 'content', edit: 'newString' };

export interface ToolArgsProgress {
  /** path 字段闭包值（path 在 schema 序先于大字段，通常早期即闭合；未闭合不报） */
  path?: string;
  /** 目标字段在途行数（\n 转义序列计数 + 尾段非空补 1 ≈ 最终行数；字段未出现则不报） */
  lines?: number;
}

/** 平面对象 args JSON 的增量扫描：只认「"key":"string value"」与「"key":<字面量>」形态
 *  （write/edit 入参即此形态）。转义态感知（\\n 是字面反斜杠+n 不计数；\n 计一行；\u000a
 *  等价计数）；键名出现在字符串值内不误判（结构态机区分键位与值位——字符串值内的引号必为
 *  转义形态，裸引号即串界）；JSON 未闭合（流式中途）合法，扫到哪算哪。畸形串最坏情形=进度
 *  数值失真，语义面不受影响（真实 toolCalls 以轮终 ChatResult 为唯一权威） */
export function toolArgsProgressOf(toolName: string, argsJson: string): ToolArgsProgress {
  const field = PROGRESS_FIELD_OF[toolName];
  if (field === undefined) return {};
  type St = 'wantKey' | 'inKey' | 'wantColon' | 'wantVal' | 'inVal' | 'skipVal' | 'wantNext';
  let st: St = 'wantKey';
  let key = '';
  let cur = ''; // 当前字符串值的在途原文（转义序列不回放原文，path 只取 ASCII 直书面）
  let lines = 0;
  let tail = 0; // 目标字段末个换行后的字符数（>0 = 还有半行，行数 +1）
  let sawField = false;
  let path: string | undefined;
  let escape = false;
  let uniN = 0;
  let uniBuf = '';
  for (let i = 0; i < argsJson.length; i += 1) {
    const c = argsJson[i];
    const inStr = st === 'inKey' || st === 'inVal';
    if (uniN > 0) {
      // \uXXXX 后 4 位十六进制收集（escape 位已复位，本分支独占消费防普通路径双计）
      uniN -= 1;
      uniBuf += c;
      if (uniN === 0) {
        if (st === 'inVal' && key === field) {
          if (uniBuf.toLowerCase() === '000a') {
            lines += 1;
            tail = 0;
          } else {
            tail += 1;
          }
        }
        if (st === 'inVal' && key === 'path') {
          const code = parseInt(uniBuf, 16);
          if (Number.isFinite(code)) cur += String.fromCodePoint(code);
        }
      }
      continue;
    }
    if (inStr && escape) {
      escape = false;
      const onField = st === 'inVal' && key === field;
      const onPath = st === 'inVal' && key === 'path';
      if (c === 'u') {
        uniN = 4;
        uniBuf = '';
        continue;
      }
      // path 值回放解码原文（Windows 路径的 \\ 转义不回放即成「C:Userssunshine」断路径）
      if (onPath) cur += c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c;
      if (onField && c === 'n') {
        lines += 1;
        tail = 0;
      } else if (onField) {
        tail += 1;
      }
      continue;
    }
    if (inStr && c === '\\') {
      escape = true;
      continue;
    }
    if (inStr && c === '"') {
      if (st === 'inKey') {
        st = 'wantColon';
      } else {
        if (key === 'path') path = cur;
        cur = '';
        st = 'wantNext';
      }
      continue;
    }
    if (st === 'wantKey') {
      if (c === '"') {
        key = '';
        st = 'inKey';
      }
      continue;
    }
    if (st === 'inKey') {
      key += c;
      continue;
    }
    if (st === 'wantColon') {
      if (c === ':') st = 'wantVal';
      continue;
    }
    if (st === 'wantVal') {
      if (c === '"') {
        cur = '';
        if (key === field) {
          sawField = true;
          lines = 0;
          tail = 0;
        }
        st = 'inVal';
      } else if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') {
        st = 'skipVal'; // 布尔/null/数字字面量：扫到边界为止（平铺 schema 无嵌套）
      }
      continue;
    }
    if (st === 'inVal') {
      if (key === 'path') cur += c;
      if (key === field) {
        if (c === '\n') {
          lines += 1;
          tail = 0;
        } else {
          tail += 1;
        }
      }
      continue;
    }
    // skipVal / wantNext：值边界扫描
    if (c === ',') st = 'wantKey';
    else if (c === '}') break;
  }
  return {
    ...(path !== undefined ? { path } : {}),
    ...(sawField ? { lines: lines + (tail > 0 ? 1 : 0) } : {}),
  };
}
