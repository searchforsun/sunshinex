import { useEffect, useRef, useState, type RefObject } from 'react';
import { filterCommands, type CmdItem } from '../CommandPalette';
import { slashTokenAt } from '../mention-palette';
import { setKnownSlashCommands } from '../components/entity-ref';
import type { WelcomeComposerConn } from './welcome-conn';

/** 欢迎页 / 命令面板数据簇（D62 批C，2026-11-07 自 WelcomeComposer 外提——行为零变化）：命令清单+技能
 *  清单（惰性拉取 5s 节流+项目切换强制重拉）+ 高亮/Esc 收起态 + 渲染期面板项派生。宿主只消费返回面。 */
export function useWelcomeSlash(conn: WelcomeComposerConn, picked: string, goal: string, goalRef: RefObject<HTMLTextAreaElement | null>) {
  /** G14.213 欢迎页 / 命令面板(与会话内同构):命令清单+技能(skillsGroups,无会话依赖) */
  const [welcomeCmdData, setWelcomeCmdData] = useState<{ commands: string[]; descriptions: Record<string, string>; supported: string[] } | null>(null);
  const [welcomeSkills, setWelcomeSkills] = useState<Array<{ id: string; desc: string }>>([]);
  const [welcomeCmdActive, setWelcomeCmdActive] = useState(0);
  const [welcomeSlashDismissed, setWelcomeSlashDismissed] = useState<string | null>(null);
  useEffect(() => {
    conn.commands().then(setWelcomeCmdData, () => setWelcomeCmdData(null));
  }, [conn]);
  /** 在册命令/技能名注册（粘贴 `/cmd` 文本反解析成实体 chip 的判据；清单落定即刷新） */
  useEffect(() => {
    setKnownSlashCommands(welcomeCmdData?.commands ?? [], welcomeSkills.map((s) => s.id));
  }, [welcomeCmdData, welcomeSkills]);
  /** G14.213 技能清单惰性拉取:敲 `/`/点开 + 面板起手拉(挂载即拉会污染 G8c skillsGroupsCalls 计数)。
   *  2026-10-31 用户裁定:主动触发即可拉最新清单,5s 节流防抖(时间戳闸替代单次布尔闸——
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
        const out: Array<{ id: string; desc: string }> = [];
        // 停用技能不进出牌候选(与会话内 use-command-palette 同口径;2026-11-09 用户裁定补欢迎页同款)
        for (const g of r.groups) for (const s of g.skills) if (s.disabled === true) continue; else if (!out.some((x) => x.id === s.id)) out.push({ id: s.id, desc: s.description ?? '' });
        setWelcomeSkills(out);
      },
      () => undefined,
    );
  };
  // 项目切换/新建登记后静默重拉（2026-10-30 用户裁定「创建项目后该加载都要静默加载」）：切换即清空旧项目
  // 技能（2026-11-09 用户实测「换目录后 / + 内容要随之更换」——旧清单残留到新应答落定前）；已拉过清单时
  // 切到新项目（选中/新建/登记）即强制重拉该 root 的 skills（绕过 5s 节流——项目语义变更非防抖对象）；
  // 未拉过（还没敲 `/`）不拉，惰性口径与 G8c 计数污染防护不变（同 workspaceFiles 的 [picked] effect 对照口径）
  useEffect(() => {
    setWelcomeSkills([]);
    if (welcomeSkillsAtRef.current === 0) return;
    fetchWelcomeSkills(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);
  /** G14.213 欢迎页 / 面板项派生单点(渲染期与 keydown 两面共用——此前 keydown 内联一份逐字同构):
   *  行首 /token → 命令+技能;行中 → 仅技能池(2026-11-05 用户二次裁定与会话内同构);空数组=面板不开 */
  const slashItemsAt = (text: string, caret: number): CmdItem[] => {
    const tok = slashTokenAt(text, caret);
    if (tok === null || welcomeCmdData === null || `/${tok.query}` === (welcomeSlashDismissed ?? '\u0000')) return [];
    const q = tok.query.toLowerCase();
    const skills = welcomeSkills
      .filter((s) => q === '' || s.id.toLowerCase().startsWith(q) || s.id.toLowerCase().includes(q))
      .slice(0, 8)
      .map((s) => {
        const idx = s.id.toLowerCase().indexOf(q);
        return { cmd: `/${s.id}`, name: s.id, desc: s.desc, idx: idx < 0 ? s.id.length : idx, ok: true, kind: 'skill' as const };
      });
    const cmds = tok.atStart ? filterCommands(welcomeCmdData.commands, welcomeCmdData.descriptions, tok.query, welcomeCmdData.supported) : [];
    return [...cmds, ...skills];
  };
  /** 渲染期面板项(光标位置取 textarea 现值;空=面板不开) */
  const welcomeSlashItems = (() => {
    const items = slashItemsAt(goal, goalRef.current?.selectionStart ?? goal.length);
    return items.length > 0 ? items : null;
  })();
  return { welcomeCmdData, welcomeSkills, welcomeCmdActive, setWelcomeCmdActive, welcomeSlashDismissed, setWelcomeSlashDismissed, fetchWelcomeSkills, welcomeSlashItems, slashItemsAt };
}
