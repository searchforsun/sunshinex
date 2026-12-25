/**
 * sunshinex rules 子命令族（creator CLI）：全局 AGENTS.md 规范文档 get / set。
 * 路径与读写走 harness/context/loader.ts 单点（globalAgentsPath / readGlobalAgentsText /
 * writeGlobalAgents，与 serve /settings/agents-doc 同源；SUNSHINEX_GLOBAL_AGENTS 语义键目录覆盖）。
 * set 的 --file 是 CLI 本机路径（相对 cwd 解析）；--spec-file 读 {content}（与 --file 互斥）。
 * 通道即语义：结果面 stdout、错误 JSON 信封（--json）或 usage + exit 1。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { globalAgentsPath, readGlobalAgentsText, writeGlobalAgents } from '../../harness/context/loader';
import { t } from '../../i18n';
import { emitError, emitJson } from './json-out';
import { parseSubArgs } from './parse-sub-args';
import { loadSpecFile } from './spec-file';

export const RULES_FLAG_KEYS: readonly string[] = ['file', 'spec-file', 'json', 'consume-spec'];

function usage(): string {
  return t(
    'usage: sunshinex rules get [--json] | set (--file=<path> | --spec-file=<abs>) [--json]',
    '用法：sunshinex rules get [--json] | set（--file=<路径> | --spec-file=<绝对路径>）[--json]',
  );
}

function getCmd(args: string[]): number {
  const p = parseSubArgs(args, { bool: ['json'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return emitError('INVALID_ARG', usage(), json);
  const file = globalAgentsPath();
  const content = readGlobalAgentsText() ?? '';
  const exists = fs.existsSync(file);
  if (json) {
    emitJson({ ok: true, path: file, exists, content });
  } else {
    console.log(exists ? content : t(`(no global rules file: ${file})`, `（无全局规范文件：${file}）`));
  }
  return 0;
}

function setCmd(args: string[]): number {
  const p = parseSubArgs(args, { value: ['file', 'spec-file'], bool: ['json', 'consume-spec'] });
  const json = p.flags.json === true;
  if (p.bad || p.positional.length > 0) return emitError('INVALID_ARG', usage(), json);
  const fileFlag = typeof p.flags.file === 'string' ? p.flags.file : undefined;
  const specFlag = typeof p.flags['spec-file'] === 'string' ? p.flags['spec-file'] : undefined;
  // spec §2.2：--spec-file 与逐项旗标（--file）互斥；恰需其一
  if ((fileFlag === undefined) === (specFlag === undefined)) {
    return emitError('INVALID_ARG', 'exactly one of --file=<path> or --spec-file=<abs> is required', json);
  }
  let content: string;
  if (specFlag !== undefined) {
    const loaded = loadSpecFile(specFlag, p.flags['consume-spec'] === true, ['content']);
    if (!loaded.ok) return emitError(loaded.code, loaded.error, json);
    if (typeof loaded.spec['content'] !== 'string') return emitError('SPEC_INVALID', 'spec field "content" must be a string', json);
    content = loaded.spec['content'];
  } else {
    try {
      content = fs.readFileSync(path.resolve(fileFlag as string), 'utf8');
    } catch (e) {
      return emitError('INVALID_ARG', `cannot read --file: ${fileFlag} (${e instanceof Error ? e.message : String(e)})`, json);
    }
  }
  const target = globalAgentsPath();
  writeGlobalAgents(content);
  if (json) emitJson({ ok: true, path: target });
  else console.log(t(`ok: global rules written (${target})`, `ok：全局规范已写入（${target}）`));
  return 0;
}

/** 命令入口：rules 子命令族；返回 exit code（0 成功 / 1 用法错或写失败），调用方落 process.exitCode */
export async function runRules(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === 'get') return getCmd(rest);
  if (sub === 'set') return setCmd(rest);
  return emitError('INVALID_ARG', usage(), args.includes('--json'));
}
