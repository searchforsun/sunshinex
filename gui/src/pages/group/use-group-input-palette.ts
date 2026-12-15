import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, KeyboardEvent as ReactKeyboardEvent, MutableRefObject, SetStateAction } from 'react';
import type { Connection } from '../../connection';
import type { SunxGroupMemberRow, SunxRoomTarget } from '../../connection-types';
import type { CmdItem } from '../../CommandPalette';
import { entityRefOfRefItem, insertEntityPick, setKnownSlashCommands, type EntityRef } from '../../components/entity-ref';
import { useCommandPalette, slashItemsFor, skillLeaf } from '../chat/use-command-palette';
import { useRefCatalog } from '../../components/use-chat-ref-entries';
import { refTokenAt, refPanelItems as buildRefPanelItems } from '../../ref-palette';
import type { RefItem, RefPal } from '../../ref-palette';
import { slashTokenAt } from '../chat/mention';
import { SUNX_EXCLUDED_COMMANDS, SUNX_GROUP_COMMANDS } from './group-commands';
import { allMentionToken } from './group-message-view';

// D114 批4 拆分件（docs/TECH-DEBT-LOG.md D114；三面板键链）：群输入框 @成员 /「/」命令 / $#引用
// 三面板的状态机+键盘链+点选链自 GroupChatPage.tsx 迁出——面板开关态（mentionOpen/mentionQuery/
// mentionFrom/mentionActive/slashHidden/refPal/refActive）、候选派生（mentionCandidates/slashItems/
// refItems）、点选（addMention/addAll/pickSlash/pickRef/onInputClick）、输入变更再估（syncPalettesOnChange）、
// keydown 三链（paletteKeyDown）、外点收口（closeInputPops）。挂起态字段纪律同 TUI approval.ts：
// 面板态在 hook、宿主差异面（members/setMentions/setMentionAll）经 opts 注入，GroupChatPage 消费面同形。

export function useGroupInputPalette(opts: {
  conn: Connection;
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  members: SunxGroupMemberRow[];
  setMentions: Dispatch<SetStateAction<SunxRoomTarget[]>>;
  setMentionAll: (v: boolean) => void;
  /** 实体 chip 账本（与宿主 send 展开共用；$/# 与 / 面板选中共用） */
  entityLedger: MutableRefObject<Map<string, EntityRef>>;
}): {
  // @ 面板
  mentionOpen: boolean;
  setMentionOpen: Dispatch<SetStateAction<boolean>>;
  mentionActive: number;
  setMentionActive: Dispatch<SetStateAction<number>>;
  mentionActiveRef: MutableRefObject<HTMLButtonElement | null>;
  mentionCandidates: SunxGroupMemberRow[];
  addMention: (m: SunxGroupMemberRow) => void;
  addAll: () => void;
  // 「/」面板
  slashItems: CmdItem[] | null;
  slashActive: number;
  cmdActive: number;
  setCmdActive: (v: number) => void;
  slashHidden: boolean;
  setSlashHidden: Dispatch<SetStateAction<boolean>>;
  pickSlash: (item: CmdItem) => void;
  // $/# 面板
  refPal: RefPal | null;
  setRefPal: Dispatch<SetStateAction<RefPal | null>>;
  refActive: number;
  setRefActive: Dispatch<SetStateAction<number>>;
  refItems: ReturnType<typeof buildRefPanelItems> | null;
  refEntries: ReturnType<typeof useRefCatalog>['refEntries'];
  loadRefEntries: () => void;
  refEntriesLoadedRef: ReturnType<typeof useRefCatalog>['refEntriesLoadedRef'];
  pickRef: (item: RefItem) => void;
  // 三面板协调
  onInputClick: () => void;
  syncPalettesOnChange: (v: string) => void;
  paletteKeyDown: (e: ReactKeyboardEvent<HTMLTextAreaElement>) => boolean;
  closeInputPops: () => void;
} {
  const { conn, input, setInput, inputRef, members, setMentions, setMentionAll, entityLedger } = opts;
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionFrom, setMentionFrom] = useState<number | null>(null);
  /** @ 面板键盘游标（2026-11-28 六轮「@ 支持上下选择」）：0=全体成员行,1..n=成员;↑↓ 循环,
   *  Enter 选中,hover 同步;行滚动跟游标(scrollIntoView nearest,RefPalette 同款)。 */
  const [mentionActive, setMentionActive] = useState(0);
  const mentionActiveRef = useRef<HTMLButtonElement | null>(null);
  /** 「/」面板外点收口闸（2026-11-28 三轮裁定「点击其他地方自动关闭，再次点击输入框再显示」）：
   *  面板项由输入内容派生，外点关闭后需隐蔽闸；输入框点击/继续输入即复位重开。 */
  const [slashHidden, setSlashHidden] = useState(false);
  /** $/# 引用面板（2026-11-28 三轮裁定「# $ 也要提示和 chip」）：目录=useRefCatalog(catalog-only)，
   *  触发/过滤/插入复用 ref-palette 单点；群 send 前按目录 expandRefNames 还原 id。 */
  const [refPal, setRefPal] = useState<RefPal | null>(null);
  const [refActive, setRefActive] = useState(0);
  const { refEntries, loadRefEntries, refEntriesLoadedRef } = useRefCatalog({ conn });
  const refItems = useMemo(
    () => (refPal === null ? null : buildRefPanelItems(refEntries, refPal.query, refPal.sym)),
    [refPal, refEntries],
  );
  /** 「/」面板（2026-11-27 二轮裁定「换成主对话的，分命令/技能，命令带说明」）：复用
   *  useCommandPalette 数据面 + CommandPalette 渲染件；群控制命令并入、/plan 排除。 */
  const { cmdData, cmdActive, setCmdActive, skills, reloadSkills } = useCommandPalette(conn);
  /** 群控制命令也纳入粘贴反解析判据（命令面板清单不含群控制三条） */
  useEffect(() => {
    setKnownSlashCommands([...(cmdData?.commands ?? []), ...SUNX_GROUP_COMMANDS], skills.flatMap((s) => (s.space !== undefined ? [s.id, skillLeaf(s.id)] : [s.id])));
  }, [cmdData, skills]);

  const mentionCandidates = useMemo(() => {
    const q = mentionQuery.trim().toLowerCase();
    return members.filter((m) => q === '' || m.name.toLowerCase().includes(q));
  }, [members, mentionQuery]);
  // 键盘活行滚动跟随（游标变/候选集变即钉可视区,RefPalette 同款 nearest 最小滚动）
  useEffect(() => {
    mentionActiveRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [mentionActive, mentionCandidates.length]);

  // 「/」面板开合沿触发一次技能现拉（开→开不打扰；与 + 面板每次现拉同口径）
  const slashWasOpenRef = useRef(false);
  useEffect(() => {
    const open = slashTokenAt(input, inputRef.current?.selectionStart ?? input.length) !== null;
    if (open && !slashWasOpenRef.current) reloadSkills();
    slashWasOpenRef.current = open;
  }, [input, reloadSkills, inputRef]);

  /** 「/」面板项（主对话同件）：群支持集 = daemon supported ∪ 群控制命令 − /plan；
   *  2026-11-28 五轮移植 caret 级触发——slashTokenAt(input, caret)（行首=命令+技能,行中=技能池,
   *  主对话同式）；@ 令牌在场即收口（同一 caret 前缀互斥）。
   *  2026-11-28 七轮「@智能体后面 支持 /」：atStart 判定放过 @ 前缀——token 之前只有行首
   *  @成员/@全体成员 与空白时仍按行首（命令+技能）;命令行解析同口径由 send 侧剥 @ 直发。
   *  命令集=daemon supported ∪ /commands 清单（群控制三条不在 SLASH_COMMANDS,仅并 supported
   *  不够） */
  const slashItems = useMemo<CmdItem[] | null>(() => {
    const caret = inputRef.current?.selectionStart ?? input.length;
    const atMatch = /(^|\s)@([^\s@]*)$/.exec(input.slice(0, caret));
    const token = atMatch === null ? slashTokenAt(input, caret) : null;
    if (token === null) return null;
    // @ 前缀放行（七轮）：token 前缀剥掉行首 @令牌序列后为空 = 等效行首
    const before = input.slice(0, token.from);
    const memberAlt = ['全体成员', 'all', ...members.map((m) => m.name)].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const atStart = before.trim() === '' || before.replace(new RegExp(`^(\\s*@(?:${memberAlt})\\s*)+`, 'u'), '').trim() === '';
    const excluded = SUNX_EXCLUDED_COMMANDS as readonly string[];
    const merged: typeof cmdData = cmdData === null ? null : {
      commands: [...new Set([...cmdData.commands, ...SUNX_GROUP_COMMANDS])].filter((c) => !excluded.includes(c)),
      // 说明不走此处——CommandPalette.cmdDescOf 对 stop/clear/continue 有权威双语条目(渲染期覆盖)
      descriptions: cmdData.descriptions,
      supported: [...new Set([...cmdData.supported, ...SUNX_GROUP_COMMANDS])].filter((c) => !excluded.includes(c)),
    };
    const items = slashItemsFor(merged, { query: token.query, atStart }, skills);
    return items.length > 0 ? items : null;
  }, [cmdData, input, skills, members, inputRef]);
  const slashActive = Math.min(cmdActive, Math.max(0, (slashItems?.length ?? 1) - 1));

  /** / 面板选中：统一实体 chip（命令=cmd、技能=skill；发送期展开 mdlink，群侧解析件同权） */
  const insertSlashChip = useCallback((item: CmdItem, from: number, caret: number): void => {
    insertEntityPick({ kind: item.kind === 'skill' ? 'skill' : 'cmd', id: item.space !== undefined ? `${item.space}:${item.name}` : item.name, label: item.name }, {
      atFrom: from,
      queryLen: Math.max(0, caret - from - 1),
      get: () => inputRef.current?.value ?? input,
      setText: setInput,
      ledger: entityLedger.current,
      close: () => {},
      pinTo: () => inputRef.current,
    });
  }, [entityLedger, input, inputRef, setInput]);
  const pickSlash = useCallback((item: CmdItem): void => {
    if (!item.ok) return;
    // caret 级插入（2026-12-10 协议统一）：替换已敲 /query 为实体 chip
    const caret = inputRef.current?.selectionStart ?? input.length;
    const tok = slashTokenAt(input, caret);
    const from = tok !== null ? tok.from : input.length;
    insertSlashChip(item, from, caret);
    setMentions([]);
    setMentionAll(false);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [input, inputRef, insertSlashChip, setMentions, setMentionAll]);
  const pickRef = useCallback((item: RefItem): void => {
    if (refPal === null) return;
    // 2026-12-10 协议统一：$/# 行插实体 chip（发送期展开 kind:id mdlink）
    insertEntityPick(entityRefOfRefItem(item), {
      atFrom: refPal.from,
      queryLen: refPal.query.length,
      get: () => inputRef.current?.value ?? input,
      setText: setInput,
      ledger: entityLedger.current,
      close: () => setRefPal(null),
      pinTo: () => inputRef.current,
    });
  }, [entityLedger, input, inputRef, refPal, setInput]);
  /** 输入框点击（2026-11-28 三轮裁定「再次点击输入框再显示」）：按点击落点 caret 重估三面板——
   *  行首 / 令牌=重开 / 面板,@ 令牌=重开 @ 面板,$/# 令牌=重开引用面板;均不命中=收口。 */
  const onInputClick = useCallback((): void => {
    const ta = inputRef.current;
    const caret = ta?.selectionStart ?? input.length;
    const v = input;
    if (slashTokenAt(v, caret) !== null) setSlashHidden(false);
    const m = /(^|\s)@([^\s@]*)$/.exec(v.slice(0, caret));
    if (m !== null) {
      setMentionOpen(true);
      setMentionQuery(m[2] ?? '');
      setMentionFrom(caret - (m[2]?.length ?? 0) - 1);
      setMentionActive(0);
      setRefPal(null);
      return;
    }
    const rt = refTokenAt(v, caret);
    if (rt !== null) {
      setMentionOpen(false);
      setMentionFrom(null);
      setRefPal(rt);
      setRefActive(0);
      loadRefEntries();
      return;
    }
    setMentionOpen(false);
    setMentionFrom(null);
    setRefPal(null);
  }, [input, loadRefEntries, inputRef]);

  const addMention = useCallback((m: SunxGroupMemberRow): void => {
    setMentions((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, { id: m.id, name: m.name }]));
    setMentionAll(false);
    const token = `@${m.name} `;
    setInput((v) => {
      if (mentionFrom !== null) return `${v.slice(0, mentionFrom)}${token}${v.slice(mentionFrom + 1 + mentionQuery.length)}`;
      return `${v}${v === '' || v.endsWith(' ') ? '' : ' '}${token}`;
    });
    setMentionOpen(false);
    setMentionFrom(null);
    setMentionQuery('');
  }, [mentionFrom, mentionQuery, setInput, setMentions, setMentionAll]);
  const addAll = useCallback((): void => {
    setMentions([]);
    setMentionAll(true);
    const token = `${allMentionToken()} `;
    setInput((v) => {
      if (mentionFrom !== null) return `${v.slice(0, mentionFrom)}${token}${v.slice(mentionFrom + 1 + mentionQuery.length)}`;
      return `${v}${v === '' || v.endsWith(' ') ? '' : ' '}${token}`;
    });
    setMentionOpen(false);
    setMentionFrom(null);
    setMentionQuery('');
  }, [mentionFrom, mentionQuery, setInput, setMentions, setMentionAll]);

  /** 输入变更三面板再估（原 ComposerCard onChange 内联态机平迁）：@ 令牌在场=开 @ 面板（查询变更
   *  重置游标防落空）;$/# 令牌在场=开引用面板（与 @ 同一 caret 前缀互斥）;均不命中=收口;「/」
   *  令牌在场=复位外点收口闸（继续输入即再显示）。 */
  const syncPalettesOnChange = useCallback((v: string): void => {
    const caret = inputRef.current?.selectionStart ?? v.length;
    const match = /(^|\s)@([^\s@]*)$/.exec(v.slice(0, caret));
    const rt = refTokenAt(v, caret);
    if (match !== null) {
      setMentionOpen(true);
      setMentionQuery(match[2] ?? '');
      setMentionFrom(caret - (match[2]?.length ?? 0) - 1);
      setMentionActive(0); // 查询变更重置游标（残留箭头位防落空）
      setRefPal(null);
    } else if (rt !== null) {
      // $/# 引用面板（2026-11-28 三轮裁定）：与 @ 互斥（同一 caret 前缀不可能同时命中）
      setMentionOpen(false);
      setMentionFrom(null);
      setRefPal(rt);
      setRefActive(0);
      loadRefEntries();
    } else {
      setMentionOpen(false);
      setMentionFrom(null);
      if (refPal !== null) setRefPal(null);
    }
    // 「/」面板：继续输入即复位外点收口闸（再显示）
    if (slashTokenAt(v, inputRef.current?.selectionStart ?? v.length) !== null) setSlashHidden(false);
  }, [inputRef, loadRefEntries, refPal]);

  /** 三面板 keydown 键链（原 ComposerCard onKeyDown 内联链平迁）：↑↓/Enter/Esc 各链自洽——
   *  @ 链（0=全体成员行循环）/ $# 链（Tab·Enter 选中）/「/」链（Tab 补全,Enter 查询=完整命令名时
   *  不拦截——落宿主 Enter→send,主对话同款）。消费=true 宿主短路;false=落宿主后续分支。 */
  const paletteKeyDown = useCallback((e: ReactKeyboardEvent<HTMLTextAreaElement>): boolean => {
    // @ 成员面板键盘链（2026-11-28 六轮「@ 支持上下选择」）：↑↓ 循环(0=全体成员行) /
    // Enter 选中 / Esc 收口;面板不在场或零候选时自然落下方分支
    if (mentionOpen && mentionCandidates.length > 0) {
      const rows = mentionCandidates.length + 1; // 首行=全体成员
      if (e.key === 'ArrowDown') { e.preventDefault(); setMentionActive((a) => (a + 1) % rows); return true; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMentionActive((a) => (a - 1 + rows) % rows); return true; }
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        const a = Math.min(mentionActive, rows - 1);
        if (a === 0) addAll();
        else {
          const c = mentionCandidates[a - 1];
          if (c !== undefined) addMention(c);
        }
        return true;
      }
      if (e.key === 'Escape') { e.preventDefault(); setMentionOpen(false); setMentionFrom(null); return true; }
    }
    // $/# 引用面板键盘链（主对话同款）：↑↓ 选行 / Tab·Enter 选中 / Esc 收口
    if (refPal !== null && refItems !== null && refItems.length > 0) {
      const rActive = Math.max(0, Math.min(refActive, refItems.length - 1));
      if (e.key === 'ArrowDown') { e.preventDefault(); setRefActive(Math.min(rActive + 1, refItems.length - 1)); return true; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setRefActive(Math.max(rActive - 1, 0)); return true; }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing)) {
        e.preventDefault();
        pickRef(refItems[rActive]!);
        return true;
      }
      if (e.key === 'Escape') { e.preventDefault(); setRefPal(null); return true; }
    }
    // 「/」面板键盘链（主对话同款）：↑↓ 选行 / Tab 补全 / Enter 补全(查询=完整命令名时
    // 落发送,主对话同款) / Esc 收口
    if (slashItems !== null && slashItems.length > 0) {
      const active = Math.min(cmdActive, slashItems.length - 1);
      if (e.key === 'ArrowDown') { e.preventDefault(); setCmdActive(Math.min(active + 1, slashItems.length - 1)); return true; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setCmdActive(Math.max(active - 1, 0)); return true; }
      const caret = (e.currentTarget as HTMLTextAreaElement).selectionStart ?? input.length;
      const tok = slashTokenAt(input, caret);
      const queryFull = tok !== null ? input.slice(tok.from + 1, caret) : '';
      const item = slashItems[active]!;
      if (e.key === 'Tab') {
        e.preventDefault();
        if (tok !== null) insertSlashChip(item, tok.from, caret);
        return true;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        if (tok !== null && item.cmd !== `/${queryFull}`) {
          e.preventDefault();
          insertSlashChip(item, tok.from, caret);
          return true;
        }
      }
      if (e.key === 'Escape') { e.preventDefault(); setSlashHidden(true); return true; }
    }
    return false;
  }, [mentionOpen, mentionActive, mentionCandidates, addAll, addMention, refPal, refItems, refActive, pickRef, slashItems, cmdActive, input, inputRef, insertSlashChip]);

  /** 外点收口（输入类三面板臂，原 mousedown effect 内联置位平迁）：@/「/」/$# 三面板全收——
   *  +/权限/模型 pill 弹层与 ⋯ 菜单归宿主自管（分域接管语义见宿主 effect 注释）。 */
  const closeInputPops = useCallback((): void => {
    setMentionOpen(false);
    setSlashHidden(true);
    setRefPal(null);
  }, []);

  return {
    mentionOpen, setMentionOpen,
    mentionActive, setMentionActive,
    mentionActiveRef,
    mentionCandidates,
    addMention, addAll,
    slashItems, slashActive, cmdActive, setCmdActive, slashHidden, setSlashHidden, pickSlash,
    refPal, setRefPal, refActive, setRefActive, refItems, refEntries, loadRefEntries, refEntriesLoadedRef,
    pickRef,
    onInputClick, syncPalettesOnChange, paletteKeyDown, closeInputPops,
  };
}
