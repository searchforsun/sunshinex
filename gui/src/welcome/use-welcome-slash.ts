import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CmdItem } from '../CommandPalette';
import { slashTokenAt } from '../mention-palette';
import { setKnownSlashCommands } from '../components/entity-ref';
import { slashItemsFor, skillLeaf, type SkillRow } from '../pages/chat/use-command-palette';
import type { WelcomeComposerConn } from './welcome-conn';

/** 欢迎页 / 命令面板数据簇（D62 批C， 自 WelcomeComposer 外提）：命令清单+技能
 *  清单（惰性拉取；/ 面板每次打开强制现拉+项目切换强拉）+ 高亮/Esc 收起态 + 渲染期面板项派生。宿主只消费返回面。
 *  与会话内 use-command-palette 同构——面板行显裸名叶 + 「插件 id · 描述」
 *  （slashItemsFor 单点），不再呈全名 `/superpowers:brainstorming`。 */
export function useWelcomeSlash(conn: WelcomeComposerConn, picked: string, goal: string, goalRef: RefObject<HTMLTextAreaElement | null>) {
  /** G14.213 欢迎页 / 命令面板(与会话内同构):命令清单+技能(skillsGroups,无会话依赖) */
  const [welcomeCmdData, setWelcomeCmdData] = useState<{ commands: string[]; descriptions: Record<string, string>; supported: string[] } | null>(null);
  const [welcomeSkills, setWelcomeSkills] = useState<SkillRow[]>([]);
  const [welcomeCmdActive, setWelcomeCmdActive] = useState(0);
  const [welcomeSlashDismissed, setWelcomeSlashDismissed] = useState<string | null>(null);
  useEffect(() => {
    conn.commands().then(setWelcomeCmdData, () => setWelcomeCmdData(null));
  }, [conn]);
  /** 在册命令/技能名注册（粘贴 `/cmd` 文本反解析成实体 chip 的判据；插件技能双形全名+叶同注册，
   *  与会话内 use-command-palette 同口径） */
  useEffect(() => {
    setKnownSlashCommands(welcomeCmdData?.commands ?? [], welcomeSkills.flatMap((s) => (s.pluginId !== undefined ? [s.id, skillLeaf(s.id)] : [s.id])));
  }, [welcomeCmdData, welcomeSkills]);
  /** G14.213 技能清单惰性拉取:敲 `/`/点开 + 面板起手拉(挂载即拉会污染 G8c skillsGroupsCalls 计数)。
   *  主动触发即可拉最新清单,5s 节流防抖(时间戳闸替代单次布尔闸——
   *  首拉恒过,窗口内重复触发静默跳过) */
  const WELCOME_SKILLS_THROTTLE_MS = 5000;
  const welcomeSkillsAtRef = useRef(0);
  /** 清单恒属当前工作区:应答按发起时的 root 落位,非当前工作区的迟到应答丢弃 */
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  const fetchWelcomeSkills = (force = false): void => {
    if (!force && Date.now() - welcomeSkillsAtRef.current < WELCOME_SKILLS_THROTTLE_MS) return;
    welcomeSkillsAtRef.current = Date.now();
    const root = picked;
    conn.skillsGroups?.(root).then(
      (r) => {
        if (pickedRef.current !== root) return;
        // 停用技能不进出牌候选(与会话内 use-command-palette 同口径; 补欢迎页同款);
        // 插件 id 随行(行派生「插件 id · 描述」与插入面全名,同 Chat 技能区投影)
        const seen = new Set<string>();
        const out: SkillRow[] = [];
        for (const g of r.groups) {
          const pluginId = g.source === 'plugin' && g.project !== undefined ? g.project : undefined;
          for (const s of g.skills) {
            if (s.disabled === true) continue;
            if (seen.has(s.id)) continue;
            seen.add(s.id);
            out.push({ id: s.id, desc: s.description ?? s.name ?? '', ...(pluginId !== undefined ? { pluginId } : {}) });
          }
        }
        setWelcomeSkills(out);
      },
      () => undefined,
    );
  };
  // 项目切换/新建登记后静默重拉（「创建项目后该加载都要静默加载」）：切换即清空旧项目
  // 技能（「换目录后 / + 内容要随之更换」——旧清单残留到新应答落定前）；已拉过清单时
  // 切到新项目（选中/新建/登记）即强制重拉该 root 的 skills（绕过 5s 节流——项目语义变更非防抖对象）；
  // 未拉过（还没敲 `/`）不拉，惰性口径与 G8c 计数污染防护不变（同 workspaceFiles 的 [picked] effect 对照口径）
  useEffect(() => {
    setWelcomeSkills([]);
    if (welcomeSkillsAtRef.current === 0) return;
    fetchWelcomeSkills(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);
  /** / 面板每次由关到开现拉技能清单(绕过 5s 节流):「+ 能第一时间识别新装技能,/ 不能」根修——
   *  运行/其他窗口新装的技能在首次敲 / 打开面板即见(与 + 面板每次挂载现拉同口径)。 */
  const slashOpenRef = useRef(false);
  useEffect(() => {
    const open = slashTokenAt(goal, goalRef.current?.selectionStart ?? goal.length) !== null;
    if (open && !slashOpenRef.current) fetchWelcomeSkills(true);
    slashOpenRef.current = open;
  }, [goal]);
  /** G14.213 欢迎页 / 面板项派生单点(渲染期与 keydown 两面共用):行首 /token → 命令+技能;行中 →
   *  仅技能池(与会话内同构);空数组=面板不开。技能行派生走 slashItemsFor
   *  会话内单点（裸名叶+「插件 id · 描述」, 统一,自派生副本退役） */
  const slashItemsAt = (text: string, caret: number): CmdItem[] => {
    const tok = slashTokenAt(text, caret);
    if (tok === null || `/${tok.query}` === (welcomeSlashDismissed ?? '\u0000')) return [];
    return slashItemsFor(welcomeCmdData, { query: tok.query, atStart: tok.atStart }, welcomeSkills);
  };
  /** 渲染期面板项(光标位置取 textarea 现值;空=面板不开) */
  const welcomeSlashItems = (() => {
    const items = slashItemsAt(goal, goalRef.current?.selectionStart ?? goal.length);
    return items.length > 0 ? items : null;
  })();
  return { welcomeCmdData, welcomeSkills, welcomeCmdActive, setWelcomeCmdActive, welcomeSlashDismissed, setWelcomeSlashDismissed, fetchWelcomeSkills, welcomeSlashItems, slashItemsAt };
}
