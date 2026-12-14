import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { SunxIcon } from '../sunx-icon';
import { DEFAULT_GROUP_ID, groupIdOf } from '../group-contract';
import { platformMeta } from '../channel-platforms';
import type { Connection, ScheduleTargetKind } from '../connection';
import type { TargetOpt } from './schedule-target';

/**
 * 定时任务指令落点清单装载（ScheduleConfig 外提,D73 批；D62 批J use-menu-* 数据钩同径）：
 * 三族目标行集各一 state + 各一惰拉 effect——项目指定会话（打开选择器时按当前工作区根拉，
 * 过滤归档/side 行）、SUNX 会话（切到 SUNX 时拉,「会话名 · 群组名」一主一副+冠标）、
 * 通道聊天（切到通道时拉,配置×绑定 join,平台图标富化,残留绑定不显示）。
 * 惰性一次性：行集 null=未载,载过不重拉;resetProjSessRows=工作区改选时作废缓存（宿主 pill
 * 点击链调用）。拉取失败按空清单降级（选择器空态提示,任务保存面才是权威错误面）。
 */
export function useScheduleTargets(conn: Connection, target: ScheduleTargetKind, picked: string, projSessOpen: boolean): {
  projSessRows: TargetOpt[] | null;
  resetProjSessRows: () => void;
  sunxRows: TargetOpt[] | null;
  chanRows: TargetOpt[] | null;
} {
  const [projSessRows, setProjSessRows] = useState<TargetOpt[] | null>(null);
  const [sunxRows, setSunxRows] = useState<TargetOpt[] | null>(null);
  const [chanRows, setChanRows] = useState<TargetOpt[] | null>(null);
  const resetProjSessRows = (): void => setProjSessRows(null);

  // 项目指定会话清单（2026-12-07）：打开选择器时按当前工作区根惰拉；默认锚/未选根=空列提示
  useEffect(() => {
    if (!projSessOpen || projSessRows !== null) return;
    const root = picked.trim();
    if (root === '' || root === 'default' || typeof conn.sessionsOf !== 'function') {
      setProjSessRows([]);
      return;
    }
    let alive = true;
    conn.sessionsOf(root).then(
      (rows) => {
        if (!alive) return;
        setProjSessRows(
          rows
            .filter((r) => (r as { archived?: boolean; side?: boolean }).archived !== true && (r as { side?: boolean }).side !== true)
            .map((r) => ({
              id: r.id,
              title: r.title ?? r.firstUser ?? t('New session', '新会话'),
              sub: r.liveSessionId !== undefined ? t('Open', '已在座') : undefined,
            })),
        );
      },
      () => {
        if (alive) setProjSessRows([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [projSessOpen, projSessRows, picked, conn]);

  // SUNX 目标清单（只选已有，不新建）：切到 SUNX 时惰拉；失败=空列提示
  useEffect(() => {
    if (target !== 'sunx' || sunxRows !== null) return;
    if (typeof conn.sunxSessions !== 'function') { // 旧桩缺方法守卫(use-menu-channels 同口径):测试桩降级空清单
      setSunxRows([]);
      return;
    }
    let alive = true;
    Promise.all([
      conn.sunxSessions(),
      typeof conn.sunxGroups === 'function' ? conn.sunxGroups().catch(() => []) : Promise.resolve([]),
    ]).then(
      ([rows, groups]) => {
        if (!alive) return;
        // 2026-11-21 用户裁定：不做自己的 sunx 过滤；每行前挂 Sunx 图标；
        // 名称=「会话名 · 群组名」(2026-12-07 用户裁定「一主一副」:会话名主段在前,群组=定位副段,
        // groupId 经 /sunx/groups 反查群名,侧栏归档区同口径;TwoPartLabel 拆段显形)
        const groupNames = new Map((groups as Array<{ id: string; name: string }>).map((g) => [g.id, g.name]));
        setSunxRows(
          rows.map((r) => {
            const name = r.title ?? r.firstUser ?? t('New session', '新会话');
            const gid = groupIdOf(r.groupId);
            const group = groupNames.get(gid) ?? (gid === DEFAULT_GROUP_ID ? t('Default group', '默认群组') : gid);
            return {
              id: r.id,
              title: `${name} · ${group}`,
              icon: SunxIcon,
              groupId: gid,
            };
          }),
        );
      },
      () => {
        if (alive) setSunxRows([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [target, sunxRows, conn]);

  // 通道目标清单（通道配置 × 绑定聊天，只选已有）：绑定键两段 + 配置名/聊天名富化
  useEffect(() => {
    if (target !== 'channel' || chanRows !== null) return;
    if (typeof conn.channelBindings !== 'function') { // 旧桩缺方法守卫:测试桩降级空清单
      setChanRows([]);
      return;
    }
    let alive = true;
    Promise.all([
      conn.channelBindings(),
      typeof conn.channelSessions === 'function' ? conn.channelSessions().catch(() => []) : Promise.resolve([]),
      typeof conn.settingsChannels === 'function' ? conn.settingsChannels().catch(() => ({ channels: [], warnings: [] })) : Promise.resolve({ channels: [], warnings: [] }),
    ]).then(
      ([bindings, sessions, cfg]) => {
        if (!alive) return;
        const cfgById = new Map(cfg.channels.map((c) => [c.id, c]));
        const rowByJid = new Map(sessions.map((r) => [r.id, r]));
        setChanRows(
          bindings.bindings
            .map((b): TargetOpt | null => {
              const i = b.key.indexOf(':');
              const channelId = i >= 0 ? b.key.slice(0, i) : b.key;
              const row = b.journalId !== undefined ? rowByJid.get(b.journalId) : undefined;
              // 已删除/未知通道配置的残留绑定不显示（2026-11-21 用户裁定「后台已标为删除的通道不要显示」）
              const cfgRow = cfgById.get(channelId);
              if (cfgRow === undefined) return null;
              const chatTitle =
                b.chatTitle ??
                (row as { chatTitle?: string } | undefined)?.chatTitle ??
                row?.title ??
                t('Unnamed chat', '未命名聊天');
              // 通道无自定义展示名时用平台名（飞书/Telegram…），不回退通道 id；行前挂平台图标
              const pm = platformMeta(cfgRow.platform);
              return {
                id: b.key,
                title: `${cfgRow.name ?? t(pm.en, pm.zh)} · ${chatTitle}`,
                icon: pm.Icon,
                platform: cfgRow.platform,
              };
            })
            .filter((x): x is TargetOpt => x !== null),
        );
      },
      () => {
        if (alive) setChanRows([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [target, chanRows, conn]);

  return { projSessRows, resetProjSessRows, sunxRows, chanRows };
}
