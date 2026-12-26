import { useCallback, useEffect, useState } from 'react';
import { filterCommands, fuzzyRank } from '../../CommandPalette';
import type { CmdItem } from '../../CommandPalette';
import type { Connection } from '../../connection';
import { setKnownSlashCommands } from '../../components/entity-ref';

/** 「/」命令面板数据面（D32 批B 拆分自 Chat.tsx）：GET /commands 内置清单 +
 *  面板高亮游标。slashItemsFor 令牌解析与键盘导航的消费侧留在 Chat（渲染耦合），本 hook 只承载
 *  状态与装载。行为零变化（Chat.test 命令面板组为锚）。 */
interface CmdData {
  commands: string[];
  descriptions: Record<string, string>;
  supported: string[];
  argless?: string[];
  freeText?: string[];
}

/** GUI 本地命令（客户端拦截面，daemon /commands 清单不含——G14.160 supported 过滤会吞掉）：
 *  /btw /side 在 use-chat-submit 拦截开辅助会话（带参随开随发），面板按「功能段（/compact 前）」
 *  位并入清单并置 supported/freeText（2026-12-26 用户报障「/btw /side 怎么没有」） */
const GUI_LOCAL_COMMANDS: ReadonlyArray<{ cmd: string; fallbackDesc: string }> = [
  { cmd: '/btw', fallbackDesc: 'quick questions in a side session' },
  { cmd: '/side', fallbackDesc: 'side questions, alias of btw' },
];
const GUI_LOCAL_CMDS = new Set(GUI_LOCAL_COMMANDS.map((c) => c.cmd));

/** 芯片注册名（knownSlashCommands）：GUI 本地命令（/btw /side）与 /goal 不入册——
 *  前者是客户端拦截面动作而非模型命令，后者气泡须呈普通用户文本（2026-12-26 用户裁定
 *  「第一轮有用户气泡」+报障「/btw 的 chip 渲染不对」）；入册会把用户气泡/输入框里的
 *  命令文本渲染成命令芯片；面板清单仍含（可发现可插入），芯片面按普通文本走。
 *  派发路由不受此影响（use-chat-submit 看 daemon supported 清单，非本表） */
export function knownSlashCommandNames(commands: readonly string[]): string[] {
  return commands.filter((c) => !GUI_LOCAL_CMDS.has(c) && c !== '/goal');
}

/** GUI 本地命令判别（输入框/气泡图标判型用）：/btw /side 为客户端拦截面动作,
 *  输入框高亮层与用户气泡按普通文本走——不渲染 ⌘ 小图标(2026-12-26 用户裁定) */
export function isGuiLocalCommand(word: string): boolean {
  const w = word.trim().toLowerCase();
  return GUI_LOCAL_CMDS.has(w.startsWith('/') ? w : `/${w}`);
}

/** GUI 本地命令并入 /commands 载荷（渲染面纯增广;daemon 载荷本身不变——D125 契约不受影响） */
export function augmentGuiLocalCommands(d: { commands: string[]; descriptions: Record<string, string>; supported: string[]; argless?: string[]; freeText?: string[] }): typeof d {
  const commands = [...d.commands];
  let at = commands.indexOf('/compact');
  if (at < 0) at = commands.indexOf('/kb-index');
  if (at < 0) at = commands.length;
  for (const { cmd } of GUI_LOCAL_COMMANDS) {
    if (!commands.includes(cmd)) {
      commands.splice(Math.max(0, at), 0, cmd);
      at += 1;
    }
  }
  const freeText = [...(d.freeText ?? [])];
  for (const { cmd } of GUI_LOCAL_COMMANDS) if (!freeText.includes(cmd)) freeText.push(cmd);
  const supported = [...d.supported];
  for (const { cmd } of GUI_LOCAL_COMMANDS) if (!supported.includes(cmd)) supported.push(cmd);
  const descriptions = { ...d.descriptions };
  for (const { cmd, fallbackDesc } of GUI_LOCAL_COMMANDS) {
    const bare = cmd.slice(1);
    if (descriptions[bare] === undefined) descriptions[bare] = fallbackDesc;
  }
  return { ...d, commands, descriptions, supported, ...(d.freeText !== undefined || freeText.length > 0 ? { freeText } : {}) };
}

/** 技能行数据（技能回归 / 触发面板——插入引用行，非命令派发；
 *  三源合并去重同 + 面板技能区口径） */
export interface SkillRow {
  id: string;
  desc: string;
  /** 插件技能行所属插件 id（插件分组行派生）——面板描述行呈「插件 id · 描述」，插入恒全名 */
  pluginId?: string;
}

/** 技能 id → 裸名叶（用户面显示形；`sunshinex:bro` → `bro`，扁平 id 原样） */
export function skillLeaf(id: string): string {
  const i = id.indexOf(':');
  return i < 0 ? id : id.slice(i + 1);
}

/** 技能面板行 → 实体 chip 引用（插入面单点，「同技能两面插入出 brainstorming·2
 *  消歧尾巴」根修）：id 恒全名（插件技能 `插件id:叶`、扁平技能原样）、label 恒裸名叶（用户面零前缀）
 *  ——各面（/ 面板、+ 面板、编辑卡、欢迎页、群聊、侧聊）同形铸造，同技能复用同一 chip token；
 *  此前 side-chat/欢迎页散写裸 id、label 形状漂移，同技能被判异实体触发 mintEntityToken 的 ·N 改名 */
export function skillEntityRef(item: CmdItem): { kind: 'skill' | 'cmd'; id: string; label: string } {
  if (item.kind !== 'skill') return { kind: 'cmd', id: item.name, label: item.name };
  return { kind: 'skill', id: item.pluginId !== undefined ? `${item.pluginId}:${item.name}` : item.name, label: item.name };
}

/** /commands 装载窗(「发 / 系统命令不立即生效/显示」根修面):模块级缓存 +
 *  在途 Promise 单点。接力窗竞态:新会话首条 /命令 在 Chat 挂载即提交,此刻 /commands 多半还在
 *  途——cmdData=null 曾被门控当「非命令」静默降级纯文本(/plan 当年修过硬编码旁路,其余命令全中招)。
 *  缓存让换座/接力窗零等待命中;在途 Promise 供提交侧「清单未达就等它落定再判」 */
let cmdCache: { key: Connection; data: CmdData } | null = null;
let cmdReady: Promise<CmdData | null> | null = null;

export function useCommandPalette(
  conn: Connection,
  /** 工作区 root（skills project 组源；缺省/空/'default' 只拉 user/learned——Chat 同款守卫） */
  root?: string,
): {
  cmdData: CmdData | null;
  setCmdData: React.Dispatch<React.SetStateAction<CmdData | null>>;
  cmdActive: number;
  setCmdActive: React.Dispatch<React.SetStateAction<number>>;
  skills: SkillRow[];
  /** 技能行现拉(「+ 能实时加出来,/ 不实时」根修):装载原挂载只跑一次,
   *  运行中新装技能不上 / 面板——消费侧在 / 面板弹出时调用(与 + 面板每次现拉同口径) */
  reloadSkills: () => void;
  /** /commands 在途/已决 Promise(getter 恒稳):提交侧门控在清单未达时 await 它(见上注) */
  getCmdDataReady: () => Promise<CmdData | null>;
} {
  /** 「/」命令面板(G10-C4):数据源 GET /commands;输入以 / 起手即开,焦点恒留 textarea。
   *  初值吃模块级缓存(同 conn):换座/接力窗不再有 null 空窗 */
  const [cmdData, setCmdData] = useState<CmdData | null>(() => (cmdCache !== null && cmdCache.key === conn ? cmdCache.data : null));
  const [cmdActive, setCmdActive] = useState(0);
  const [skills, setSkills] = useState<SkillRow[]>([]);
  /** 命令面板数据源(G10-C4):GET /commands 单点(清单/描述/supported);决议写模块缓存+在途单点 */
  useEffect(() => {
    if (cmdCache !== null && cmdCache.key === conn) {
      setCmdData(cmdCache.data);
      return;
    }
    const p: Promise<CmdData | null> = conn.commands().then(
      (raw) => {
        const d = raw !== null ? augmentGuiLocalCommands(raw) : null;
        if (d !== null) {
          cmdCache = { key: conn, data: d };
          cmdReady = Promise.resolve(d);
          setCmdData(d);
          return d;
        }
        cmdReady = Promise.resolve(null);
        setCmdData(null);
        return null;
      },
      () => {
        cmdReady = Promise.resolve(null);
        setCmdData(null);
        return null;
      },
    );
    cmdReady = p;
    return () => {
      if (cmdReady === p) cmdReady = null; // 卸载清在途标记,防旧 promise 冒充新 conn 的决议
    };
  }, [conn]);
  /** 技能行:GET /settings/skills 三源去重合并(与 + 面板技能区同款投影);
   *  失败静默空列(面板仅少技能组,不拖垮命令清单) */
  const reloadSkills = useCallback((): void => {
    if (typeof conn.skillsGroups !== 'function') return; // 桩面缺法即空技能行(+面板同款守卫)
    const refRoot = root !== undefined && root !== '' && root !== 'default' ? root : undefined;
    conn.skillsGroups(refRoot).then(
      (r) => {
        const seen = new Set<string>();
        const rows: SkillRow[] = [];
        for (const g of r.groups) {
          for (const s of g.skills) {
            if (s.disabled === true) continue; // 停用技能(加载开关)不进出牌候选
            if (seen.has(s.id)) continue;
            seen.add(s.id);
            const pluginId = g.source === 'plugin' && g.project !== undefined ? g.project : undefined;
            rows.push({ id: s.id, desc: s.description ?? s.name ?? '', ...(pluginId !== undefined ? { pluginId } : {}) });
          }
        }
        setSkills(rows);
      },
      () => setSkills([]),
    );
  }, [conn, root]);
  useEffect(reloadSkills, [reloadSkills]);
  /** 在册命令/技能名注册（粘贴 `/cmd` 文本反解析成实体 chip 的判据；面板装载即刷新） */
  useEffect(() => {
    setKnownSlashCommands(knownSlashCommandNames(cmdData?.commands ?? []), skills.flatMap((s) => (s.pluginId !== undefined ? [s.id, skillLeaf(s.id)] : [s.id])));
  }, [cmdData, skills]);
  const getCmdDataReady = useCallback((): Promise<CmdData | null> => cmdReady ?? Promise.resolve(null), []);
  return { cmdData, setCmdData, cmdActive, setCmdActive, skills, reloadSkills, getCmdDataReady };
}

/** slash 面板令牌清单(行中 / 也要弹——仅技能池,行首=命令+技能;
 *  kind='skill',G14.213 纯文本语义:Enter 有参=普通发送落软引用,不回命令通道;点击/Tab=
 *  补全 `/id `)。命令在前技能在后,各自按命中位排序;无匹配=空(面板自动关) */
export function slashItemsFor(
  data: { commands: string[]; descriptions: Record<string, string>; supported: string[] } | null,
  token: { query: string; atStart: boolean } | null,
  skills: SkillRow[] = [],
): CmdItem[] {
  if (token === null) return [];
  const q = token.query;
  const skillItems = skills
    .map((s) => {
      // 用户面零前缀：面板显裸名叶 + 「插件 id · 描述」；name=叶（选中插叶形软引用，模型侧裸名别名解析），pluginId 随行供插入面落全名
      const leaf = skillLeaf(s.id);
      return { cmd: `/${leaf}`, name: leaf, desc: s.pluginId !== undefined ? `${s.pluginId} · ${s.desc}` : s.desc, pluginId: s.pluginId, idx: fuzzyRank(leaf, q), ok: true, kind: 'skill' as const };
    })
    .filter((x) => x.idx >= 0)
    .sort((a, b) => a.idx - b.idx);
  if (!token.atStart) return skillItems; // 行中 = 仅技能池(命令面板只在行首)
  if (data === null) return skillItems; // 命令清单未达,技能照弹
  return [...filterCommands(data.commands, data.descriptions, token.query, data.supported), ...skillItems];
}
