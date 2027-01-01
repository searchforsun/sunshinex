import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { urlOf } from './daemon-wire';
import type { ConfigHandlerIo } from './config-handlers';
import { writeJsonAtomic } from '../catalog/io';
// 提示词槽位面（动态提示词槽位 spec §7，Task 18）：清单=listPromptSlots catalog 单点
// （两级覆盖视图），槽位定义=registry PROMPT_SLOTS 单点（成员判定/builtin 正文同源）；frontmatter
// 组装单点=composePromptOverride（catalog/prompts，CLI set 同源零第二词法）；mode 解析走 frontmatter 词法叶
import { composePromptOverride, listPromptSlots } from '../catalog/prompts';
import { isRemoteRoot } from '../config/root-scheme';
import { effectiveProjectRoot, ensureRemoteMirror, resolveConfigRoot, unlinkThrough, writeThrough } from './remote-config';
import { PROMPT_SLOTS, promptOverridePath } from '../harness/prompts/registry';
import type { PromptSlotId, PromptSlotMode } from '../harness/prompts/registry';
import { parseFrontmatterKV } from '../frontmatter';

/** 提示词槽位端点域（D73 触线轮拆分自 config-handlers.ts）：清单 / 单槽覆盖回显 / 覆盖原子写 /
 *  恢复默认（删档）四端点 + 槽位定位/落位/root 校验三助手。纯函数形 io 两面（send/readJson），
 *  config-changed 帧由 daemon 包装层 notify 注入（watcher 'prompts' 键），本叶不自广播防双发；
 *  type-only 回引 ConfigHandlerIo 编译期擦除零运行时环；路由面 daemon 直配本叶（skills/providers
 *  同范式）。共享写穿助手 writeThroughIfRemote（settings/mcp/plugins 三 PUT 同用）留宿主。
 *  槽位定义恒 PROMPT_SLOTS 注册表单点（七槽，非成员 id=unknown slot 404——词法面即注册表成员判定）；
 *  覆盖档落位走 registry promptOverridePath 单点；清单=listPromptSlots catalog 单点（两级覆盖视图，
 *  宽容口径坏档 warnings 跳过不抛死）；写=writeJsonAtomic 原子写单点（同目录 tmp+rename+缺目录
 *  递归建）；删=unlink（恢复内置默认：内置默认随程序内置绝不预写盘）。
 *  校验分野（与既有配置面同判）：400=纯请求形状（坏 scope/mode/content、project 缺 root、root 非
 *  绝对——path.resolve 伪扫 cwd 防线）；404=寻址不中（id 非 PROMPT_SLOTS 成员 / DELETE 缺档）。
 *  PUT content 组装语义：裸正文（无 frontmatter）=按 body mode 组装
 *  `---\nmode: <mode>\n---\n\n<正文>\n`；已带 frontmatter 的 content=原样直写（GET 回显覆盖文件
 *  原文，编辑后原样存回不产生双 frontmatter；此时 mode 以文件内 frontmatter 为准） */

/** 槽位定义定位单点：非 PROMPT_SLOTS 成员=undefined（四端点族共用 404 判据——id 词法面即注册表成员判定） */
function promptSlotDef(id: string): (typeof PROMPT_SLOTS)[number] | undefined {
  return PROMPT_SLOTS.find((s) => s.id === id);
}

/** 覆盖档落位（registry 单点；调用方保证 scope=project 时 root 非空） */
function promptOverrideFile(scope: 'project' | 'global', id: string, root: string): string {
  return promptOverridePath(id as PromptSlotId, scope, root);
}

/** project scope root 校验单点（端点族共用）：缺/空=root required；非绝对=伪扫 cwd 防线 400；
 *  global 恒 undefined（root 定位面忽略——与 raw/mcp/agents 面同裁定） */
function promptsRootError(scope: 'project' | 'global', rootParam: string | null): string | undefined {
  if (scope === 'global') return undefined;
  if (rootParam === null || rootParam.length === 0) return 'root required for scope=project';
  // 远程配置面（remote-config-plane 规格 R1）：ssh:// root 合法——路径解析走镜像目录
  // （resolveConfigRoot 单点），写面 write-through 远端；绝对路径校验仅约束本地 root
  if (isRemoteRoot(rootParam)) return undefined;
  if (!path.isAbsolute(rootParam)) return `root must be an absolute workspace path: ${rootParam}`;
  return undefined;
}

/** GET /prompts?root=<abs|空>（spec §7 清单端点，GUI PromptsPane 槽位菜单数据源）：行=listPromptSlots
 *  catalog 单点（七槽恒列、overrides=两级生效覆盖视图、坏档 warnings 跳过并写服务端日志）；root 空/缺省=null
 *  只列全局（无项目上下文不伪扫 cwd——catalog 口径），带 root=两级（global→project 层序）；
 *  相对 root 400。响应=条目数组裸形（`200 [{id,titleEn,titleZh,overrides}]`，timing 随
 *  catalog 行透出）。远程 root 读镜像目录（可能触发惰性拉取） */
export async function handlePromptsList(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const rootErr = rootParam !== null && rootParam.length > 0 && !path.isAbsolute(rootParam) && !isRemoteRoot(rootParam)
    ? `root must be an absolute workspace path: ${rootParam}`
    : undefined;
  if (rootErr !== undefined) {
    io.send(res, 400, { error: rootErr });
    return;
  }
  // 远程配置面（spec R1）：ssh:// root 惰性拉镜像（目录缺席=工作区登记后尚无会话,拉一次）;读根=镜像
  if (rootParam !== null && rootParam.length > 0 && isRemoteRoot(rootParam)) {
    await ensureRemoteMirror(rootParam);
  }
  const listing = listPromptSlots(rootParam !== null && rootParam.length > 0 ? effectiveProjectRoot(rootParam) : null);
  for (const w of listing.warnings) console.warn(`[prompts] ${w}`);
  io.send(res, 200, listing.entries);
}

/** GET /prompts/<id>?scope=global|project&root=<abs>（spec §7 单槽回显，编辑器装载端点）：
 *  { id, exists, path, content, mode, builtin }——content=覆盖文件原文（含 frontmatter，缺档空串）；
 *  mode=frontmatter 生效口径（registry 同判：缺/非法=append；缺档=append 缺省）；builtin=注册表
 *  默认正文。错误面：未知 id 404 / 坏 scope 400 / project 缺 root 或相对 root 400。
 *  远程 root 读镜像目录（可能触发惰性拉取） */
export async function handlePromptsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
  const def = promptSlotDef(id);
  if (def === undefined) {
    io.send(res, 404, { error: `unknown prompt slot: ${id}` });
    return;
  }
  const url = urlOf(req);
  const scope = url.searchParams.get('scope');
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const rootParam = url.searchParams.get('root');
  const rootErr = promptsRootError(scope, rootParam);
  if (rootErr !== undefined) {
    io.send(res, 400, { error: rootErr });
    return;
  }
  if (scope === 'project' && rootParam !== null && isRemoteRoot(rootParam)) {
    await ensureRemoteMirror(rootParam);
  }
  const file = promptOverrideFile(scope, id, scope === 'project' ? effectiveProjectRoot(rootParam as string) : '');
  const exists = fs.existsSync(file);
  const content = exists ? fs.readFileSync(file, 'utf8') : '';
  // mode=frontmatter 生效口径（registry 同判：kv.mode==='replace' 才 replace，缺/非法=append）
  const mode: PromptSlotMode = content !== '' && parseFrontmatterKV(content).mode === 'replace' ? 'replace' : 'append';
  io.send(res, 200, { id, exists, path: file, content, mode, builtin: def.defaultBody });
}

/** PUT /prompts/<id> body {scope, root?, mode, content}（spec §7 覆盖原子写端点）：校验序=先 id
 *  404 后 body 形状 400（首错即返零部分写）→ writeJsonAtomic 原子写（缺目录递归建）→ notify
 *  （daemon 注入，watcher 'prompts' 键 suppress+直发）→ 200 {ok:true}。content 组装语义见域头注
 *  （裸正文按 mode 组装 frontmatter / 已带 frontmatter 原样直写）。IO 失败不经本地捕获——沿
 *  dispatch 500 收口（T2/T4 同惯例）。不触发 settings reload——prompts 槽 call-time 现读（registry
 *  零缓存），装配/调用面自然生效 */
export async function handlePromptsPut(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string, notify?: (scope: 'project' | 'global', root: string | null) => void): Promise<void> {
  const def = promptSlotDef(id);
  if (def === undefined) {
    io.send(res, 404, { error: `unknown prompt slot: ${id}` });
    return;
  }
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { scope?: unknown; root?: unknown; mode?: unknown; content?: unknown } | null;
  const scope = body?.scope;
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const mode = body?.mode;
  if (mode !== 'append' && mode !== 'replace') {
    io.send(res, 400, { error: 'mode must be "append" or "replace"' });
    return;
  }
  if (typeof body?.content !== 'string') {
    io.send(res, 400, { error: 'content must be a string' });
    return;
  }
  const rootRaw = body.root;
  const rootErr = promptsRootError(scope, typeof rootRaw === 'string' ? rootRaw : null);
  if (rootErr !== undefined) {
    io.send(res, 400, { error: rootErr });
    return;
  }
  // 远程配置面（spec R1）：ssh root → 镜像写 + write-through 远端（远端权威——远端成功才落镜像,
  // 失败整体失败不落假成功）；本地 root → 原语义不变
  const remote = scope === 'project' && typeof rootRaw === 'string' && isRemoteRoot(rootRaw);
  const root = scope === 'project' ? (remote ? resolveConfigRoot(rootRaw as string) : effectiveProjectRoot(rootRaw as string)) : null;
  const target = promptOverrideFile(scope, id, root ?? '');
  const text = composePromptOverride(body.content, mode); // 组装单点（catalog/prompts，CLI set 同源）
  if (remote) {
    // 远端权威：先写远端成功后才落镜像（writeThrough 内序），失败整体失败不落假成功
    await writeThrough(rootRaw as string, `.sunshinex/prompts/${id}.md`, text);
  } else {
    writeJsonAtomic(target, text); // 原子写单点（catalog/io，D60；缺目录递归建）
  }
  notify?.(scope, root);
  io.send(res, 200, { ok: true });
}

/** DELETE /prompts/<id> body {scope, root?}（spec §7 恢复默认端点）：删覆盖档即恢复内置默认
 *  （内置最优随程序内置，绝不预写盘）；缺档 404 {error}（严格语义非幂等——恢复默认对缺档是
 *  no-op，报错优于静默 ok）。成功 → notify（同 PUT）→ 200 {ok:true}。IO 失败沿 dispatch 500 收口 */
export async function handlePromptsDelete(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse, id: string, notify?: (scope: 'project' | 'global', root: string | null) => void): Promise<void> {
  const def = promptSlotDef(id);
  if (def === undefined) {
    io.send(res, 404, { error: `unknown prompt slot: ${id}` });
    return;
  }
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { scope?: unknown; root?: unknown } | null;
  const scope = body?.scope;
  if (scope !== 'project' && scope !== 'global') {
    io.send(res, 400, { error: 'scope must be "project" or "global"' });
    return;
  }
  const rootRaw = body?.root; // scope 守卫只窄化 scope 值,body 本体仍可 null——可选链取 root
  const rootErr = promptsRootError(scope, typeof rootRaw === 'string' ? rootRaw : null);
  if (rootErr !== undefined) {
    io.send(res, 400, { error: rootErr });
    return;
  }
  // 远程配置面（spec R1）：ssh root → 先确保镜像在座（冷镜像不误判 404）再 unlink-through 远端
  // （远端权威,缺档容忍=幂等删）+ 镜像删除；本地 root → 原语义不变
  const remote = scope === 'project' && typeof rootRaw === 'string' && isRemoteRoot(rootRaw);
  if (remote) await ensureRemoteMirror(rootRaw as string);
  const root = scope === 'project' ? (remote ? resolveConfigRoot(rootRaw as string) : effectiveProjectRoot(rootRaw as string)) : null;
  const target = promptOverrideFile(scope, id, root ?? '');
  if (!fs.existsSync(target)) {
    io.send(res, 404, { error: `override file not found: ${target}` });
    return;
  }
  if (remote) {
    await unlinkThrough(rootRaw as string, `.sunshinex/prompts/${id}.md`);
  } else {
    fs.unlinkSync(target); // existsSync 后 unlink 失败（竞态移除等）沿 dispatch 500 收口
  }
  notify?.(scope, root);
  io.send(res, 200, { ok: true });
}
