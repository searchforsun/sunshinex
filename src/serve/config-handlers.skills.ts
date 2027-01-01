import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { urlOf } from './daemon-wire';
import { effectiveProjectRoot } from './remote-config';
import type { ConfigHandlerIo } from './config-handlers';
// sunx P2 Task 6：品性模板只读清单（catalog/sunx 单点两级宽容视图——无写面，弹窗挑选数据源）
import { listSunxTemplates } from '../catalog/sunx';
import { listSkills } from '../catalog/skills';
import {
  isSkillDisabled,
  learnedSkillsDir,
  loadCrossProjectSkillGroups,
  loadGlobalSkillGroups,
  loadSkillsGrouped,
  loadUserSkillsGroup,
  removeLearnedSkill,
  resolveEffectiveSkill,
  skillFileIn,
  SkillsGroup,
} from '../harness/skills';

/** 技能/品性模板端点域（D126 拆分自 config-handlers.ts）：sunx-templates 清单、skills 清单/正文/
 *  定位/删除五端点 + 行富化三件（SkillsGetRow/markDisabledSkills/enrichSkillsGroups）。纯函数形，
 *  daemon 状态零触点（io 三面只用 send/readJson）；type-only 回引 ConfigHandlerIo 编译期擦除，
 *  零运行时环——路由面 daemon 直接消费本叶（remote/ 范式同径）。
 */

/** GET /settings/sunx-templates?root=（sunx P2 Task 6，创建弹窗模板挑选数据源——handleTeamsGet 镜像，
 *  形状差异两处：①应答=宽容视图 {entries, warnings} 直落顶层（ruling 4「与 /settings/agents 同形」
 *  指条目+告警的宽容视图两面；无 builtins 键亦不包 view——弹窗消费面零嵌套取用）；②行无 bodyPreview
 *  帽（ruling 2：charter 正文全量随行——弹窗选中即回填全文，预览键零消费面）。catalog listSunxTemplates
 *  单点两级宽容清单（项目遮蔽全局标 shadowed、坏档入 warnings 跳过不抛死——全程宽容口径见 catalog
 *  模块头裁定：模板只影响表单不进装配链）。无 root → root:null 直传（listSunxTemplates 接口原生可空：
 *  项目级整体跳过只列全局——listTeams 同裁定）。只读面无写端点（模板由用户手编文件落盘，GUI 不写） */
export function handleSunxTemplatesGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? effectiveProjectRoot(rootParam) : null;
  // P5 批F 豁免（数据面参数，spec §5.3 第 7 项）：lang 选择返回模板的哪种语言字段（name/description/charter），非显示文案分支
  const lang = url.searchParams.get('lang') === 'zh' ? 'zh' : 'en';
  const listing = listSunxTemplates(root, undefined, lang);
  io.send(res, 200, {
    entries: listing.entries.map((e) => ({
      id: e.id,
      name: e.name,
      ...(e.description !== undefined ? { description: e.description } : {}),
      charter: e.charter,
      source: e.source,
      shadowed: e.shadowed,
    })),
    warnings: listing.warnings,
  });
}

/** GET /settings/skills 应答行富化形（T6 基形 + Task 25 附加字段，行基形零变化纯附加）：
 *  sourceDir=条目落盘目录（catalog listSkills 链上 SkillEntry 直映）、shadowedBy=同 id 被更高
 *  优先来源遮蔽时的胜者来源名（catalog 链上裁决——harness SkillsGroup 投影不带遮蔽关系，本面
 *  在响应侧富化供 GUI 灰显+角标；正选条目/无法锚定链的行省字段） */
type SkillsGetRow = SkillsGroup['skills'][number] & { sourceDir?: string; shadowedBy?: string; disabled?: boolean };

/** 技能行富化（Task 25，消费 catalog/skills listSkills 单点）：listSkills(anchor) 链上条目按
 *  (source,id) 建表，既有 SkillsGroup 行查表命中即补 sourceDir/shadowedBy（未命中保持原行——
 *  anchor 外的组自然落空）。anchor 语义按视图裁定：
 *  - 常规视图（root 在场）：三组全部锚定 root 链（loadSkillsGrouped 与 listSkills 同一条
 *    priorityChain——project 段组内去重口径亦一致，查表逐行命中）；
 *  - scope=all：跨项目域组各锚各域 root（handler 不重枚举域表，且异域 (source,id) 会与本链
 *    撞键——查错表即配错 sourceDir），故仅 user 组锚当前 root 链：userSkillsDir root 无关恒
 *    查表命中，shadowedBy=当前项目同名 project 技能在场即标（GUI 先见 user 行，标注随行透出；
 *    无 root=无项目上下文=无从遮蔽，整组省字段） */
/** 行停用标注(技能加载开关,默认开启):settings `disabledSkills`
 *  (逗号分隔绝对路径,SEMANTIC_KEYS 标量槽体系容纳数组语义的形态)命中即 disabled=true——GUI 卡片
 *  开关呈现关态;视图**不滤行**(开关要能拨回来)。落点键=sourceDir 绝对路径(id 跨项目/跨来源撞名) */
function markDisabledSkills(groups: SkillsGroup[]): SkillsGroup[] {
  return groups.map((g) => ({ ...g, skills: g.skills.map((s) => (isSkillDisabled(s.sourceDir) ? { ...s, disabled: true } : s)) }));
}

function enrichSkillsGroups(groups: SkillsGroup[], anchor: string | undefined, sources: ReadonlyArray<SkillsGroup['source']>): SkillsGroup[] {
  if (anchor === undefined) return groups;
  const byKey = new Map(listSkills(anchor).entries.map((e) => [`${e.source}\n${e.id}`, e] as const));
  const wanted = new Set(sources);
  return groups.map((g) => {
    if (!wanted.has(g.source)) return g;
    return {
      ...g,
      skills: g.skills.map((s): SkillsGetRow => {
        const e = byKey.get(`${g.source}\n${s.id}`);
        if (e === undefined) return s;
        return { ...s, sourceDir: e.sourceDir, ...(e.shadowedBy !== undefined ? { shadowedBy: e.shadowedBy } : {}) };
      }),
    };
  });
}

/** GET /settings/skills?root=（G8c T6，Settings 页 Skills 清单数据源）：root 在场 → loadSkillsGrouped
 *  三组固定序（project/user/learned；组内沿装载序去重、跨组不去重——重复 id 是多源同名的事实呈现，
 *  遮蔽裁决属装配面 loadSkills，视图不预裁）。无 root = 全局面（全局用户根链 + 全局插件技能；
 *  project/learned 均 root 锚定缺席——空组不占位，与 /settings·/settings/mcp「无 root 仅全局面」
 *  同裁定）。
 *  Task 25 富化：行补 sourceDir/shadowedBy（见 enrichSkillsGroups——catalog listSkills 消费单点） */
export function handleSkillsGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? effectiveProjectRoot(rootParam) : undefined;
  // scope=all(设置·技能页「项目筛选」视图):user 全局 + 注册项目域全枚举(project 组与 learned
  // 组逐域归属项目名;root 入场仅作当前项目组置首锚——设置页 root 可能为空,枚举不依赖它)
  if (url.searchParams.get('scope') === 'all') {
    const groups: SkillsGroup[] = [loadUserSkillsGroup(), ...loadCrossProjectSkillGroups(root)];
    io.send(res, 200, { groups: markDisabledSkills(enrichSkillsGroups(groups, root, ['user'])) });
    return;
  }
  const groups = enrichSkillsGroups(root !== undefined ? loadSkillsGrouped(root) : loadGlobalSkillGroups(), root, ['project', 'user', 'learned']);
  // learned 行附 body(学习技能内容原样展示;点击正文 学习|更新技能 →
  // 侧栏展开指定技能」):GUI 学习技能页展开行直读原文件(frontmatter+正文,落盘即所见);仅 learned
  // 组附(项目/user 用户资产不含正文投影,量控);读失败不落键(展开面退回 description 渲染)
  for (const g of groups) {
    if (g.source !== 'learned' || root === undefined) continue;
    for (const row of g.skills) {
      const file = skillFileIn(learnedSkillsDir(root), row.id);
      try {
        if (file !== undefined) row.body = fs.readFileSync(file, 'utf8');
      } catch { /* 缺档/读失败:不落键 */ }
    }
  }
  io.send(res, 200, { groups: markDisabledSkills(groups) });
}

/** GET /settings/skills/body?dir=&root=(点击技能描述弹窗显示 SKILL.md):dir=清单行
 *  sourceDir;只放行本次枚举(全局+注册项目域+root 链)中出现过的技能目录——不作任意路径读取面 */
export function handleSkillsBodyGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const dir = url.searchParams.get('dir');
  if (dir === null || dir.length === 0) {
    io.send(res, 400, { error: 'dir required' });
    return;
  }
  const rootParam = url.searchParams.get('root');
  const root = rootParam !== null && rootParam.length > 0 ? effectiveProjectRoot(rootParam) : undefined;
  const groups = [
    ...enrichSkillsGroups([loadUserSkillsGroup(), ...loadCrossProjectSkillGroups(root)], root, ['user']),
    ...(root !== undefined ? enrichSkillsGroups(loadSkillsGrouped(root), root, ['project', 'user', 'learned']) : []),
  ];
  const want = path.resolve(dir);
  const known = groups.some((g) => g.skills.some((s) => (s as SkillsGetRow).sourceDir !== undefined && path.resolve((s as SkillsGetRow).sourceDir!) === want));
  if (!known) {
    io.send(res, 404, { error: 'unknown skill dir' });
    return;
  }
  const file = skillFileIn(path.dirname(want), path.basename(want));
  if (file === undefined) {
    io.send(res, 404, { error: 'SKILL.md not found' });
    return;
  }
  io.send(res, 200, { body: fs.readFileSync(file, 'utf8') });
}

/** GET /settings/skills/resolve?id=&root=：技能 chip 点击定位——与装配面 loadSkills 同一优先级链/遮蔽/停用
 *  口径解析实际 SKILL.md/skill.md 绝对路径；重名 id 由链序裁决，停用胜者不再向下兜底。 */
export function handleSkillResolveGet(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = urlOf(req);
  const id = url.searchParams.get('id') ?? '';
  const rootParam = url.searchParams.get('root');
  if (rootParam === null || rootParam.length === 0) {
    io.send(res, 400, { error: 'root required' });
    return;
  }
  io.send(res, 200, resolveEffectiveSkill(effectiveProjectRoot(rootParam), id));
}

/** POST /settings/skills/rm {root, id}（学习技能删除面,GUI 学习技能页签/TUI /skills-rm
 *  共用单点）：root 必传(学习根=learnedSkillsDir(root) 工作区锚定);删除原语 removeLearnedSkill
 *  只作用于学习根(id 规范校验防路径逃逸,project/user 用户资产物理不可达)。404=学习根无此 id
 *  (含清理失败);200 {removed:id} */
export async function handleSkillsRemove(io: ConfigHandlerIo, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const parsed = await io.readJson(req);
  if (!parsed.ok) {
    io.send(res, parsed.status, { error: parsed.error });
    return;
  }
  const body = parsed.body as { root?: unknown; id?: unknown } | null;
  if (typeof body?.root !== 'string' || body.root.length === 0) {
    io.send(res, 400, { error: 'root required' });
    return;
  }
  if (typeof body?.id !== 'string' || body.id.length === 0) {
    io.send(res, 400, { error: 'id required' });
    return;
  }
  const r = removeLearnedSkill(path.resolve(body.root), body.id);
  if (r !== 'ok') {
    io.send(res, 404, { error: `no learned skill '${body.id}'` });
    return;
  }
  io.send(res, 200, { removed: body.id });
}
