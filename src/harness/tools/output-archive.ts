import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { toolOutputLimit, toolOutputPreview } from '../../config/tool-output';

/** 工具出口预算（settings 语义键 toolOutputLimit / toolOutputPreview）：超限全文落盘、链上留预览+恢复路径 */
export interface ToolOutputArchive {
  /**
   * 工具出口预算单点：≤上限逐字节原样返回（不触目录解析）；超限截断为预览 + 落盘路径提示。
   * 落盘失败降级为纯截断提示，永不向上抛（压缩/工具链永不因归档失败而失败）。
   */
  fit(tool: string, output: string): string;
}

/**
 * 工具输出归档接缝（对标 Claude Code tool_result_budget 形态）。
 * 目录经 resolveDir 惰性求值——对齐 env 运行期求值先例，测试可自由重定向 SUNSHINEX_DATA_DIR，
 * 未超限的常规路径零目录解析开销；写入函数可注入（测试桩模拟磁盘故障）。
 * 落盘为纯文本原文（非 JSON 转义形态），模型经 read <path> 即取回完整内容（恢复路径纪律）。
 */
export function createToolOutputArchive(
  resolveDir: () => string,
  writeFile: (file: string, content: string) => void = (file, content) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  },
): ToolOutputArchive {
  const limit = toolOutputLimit();
  const previewChars = Math.min(toolOutputPreview(), limit);
  let seq = 0;
  return {
    fit(tool: string, output: string): string {
      if (output.length <= limit) return output;
      seq += 1;
      const digest = createHash('sha1').update(output).digest('hex').slice(0, 8);
      // 切点回行边界:硬切会切在行中/代码块中=半句话;末尾 400 字符内有换行则吃到该行末
      // (预览最多超 previewChars 一行),否则硬切(纯长行输出无换行可依)
      const lineEnd = output.indexOf('\n', previewChars);
      const rawCut = lineEnd !== -1 && lineEnd - previewChars <= 400 ? lineEnd + 1 : previewChars;
      const cut = Math.min(rawCut, limit);
      const preview = output.slice(0, cut);
      try {
        const file = path.join(resolveDir(), 'tool-outputs', `${seq}-${tool}-${digest}.txt`);
        writeFile(file, output);
        return `${preview}\n[truncated · full output: ${file}]`;
      } catch {
        return `${preview}\n[truncated]`;
      }
    },
  };
}
