import { useRef } from 'react';
import { msg } from '../i18n';
import { useClampedPopup } from '../use-clamped-popup';
import { Eye, NotebookPen, ShieldCheck, Unlock } from 'lucide-react';

/** 会话权限模式四档（spec §3.4；TUI/serve/欢迎页/会话内 pill 全同词汇） */
export type SessionMode = 'read-only' | 'acceptEdits' | 'full-access' | 'plan';

/** pill 回显文案四态（data-tip 与 pill-label 同源；窄视口 CSS 塌缩面 sx-main-narrow 不变） */
export function sessionModeLabel(mode: SessionMode): string {
  return mode === 'plan'
    ? msg('chat.mode.label.plan')
    : mode === 'read-only'
      ? msg('chat.mode.label.readOnly')
      : mode === 'acceptEdits'
        ? msg('dir.picker.field.workspaceEdits')
        : msg('settings.permission.fullAccess');
}

/** 远程 root 提示注脚（remote-workspace-ssh Task 14,spec §9）：full-access 在远程工作区将落到
 *  远端机器执行——pill 悬浮提示与权限菜单 full-access 行同源注脚（chat.mode.remoteNote 单点） */
export function remoteModeNote(): string {
  return msg('chat.mode.remoteNote');
}

/** pill 悬浮提示（Task 14）：远程 root 且 full-access 时在模式名后追加远程注脚；其余四态零变化 */
export function sessionModeTip(mode: SessionMode, remoteRoot?: boolean): string {
  const label = sessionModeLabel(mode);
  return mode === 'full-access' && remoteRoot === true ? `${label} · ${remoteModeNote()}` : label;
}

type ModeMenuRow = { separator: true } | { m: SessionMode; label: string; desc: string; icon: JSX.Element; disabled?: boolean };

/** 权限菜单（spec §3.4 四项两段单点——会话内 ComposerPills 与欢迎页 WelcomeComposer 两 pill 同源，
 *  此前两份逐字复制且 plan 图标已漂移[欢迎页 ListTodo 与 pill ModeIcon 的 NotebookPen 同屏不一致]）：
 *  plan 置顶（阶段三 plan-arm 接通正式开放）+分组线+三权限档；图标+双行（名称+解释）；disabled 行置灰
 *  不可选（data-tip=即将可用）。选中派发经 onPick 回调，弹层关闭归调用方（两面关闭时机语义不同）。
 *  allowPlan=false（定时任务配置）只显三权限档——定时触发无人值守，plan 会挂确认。
 *  leading（「权限弹层把主对话的搬过来」）：群聊「跟随成员」档复用同一弹层
 *  皮肤——置顶插一行富行（图标+名称+说明），active/onPick 由调用方注入；不传=主对话行为零变化。
 *  remoteRoot（Task 14）：远程工作区（ssh:// 形态根）时 full-access 行说明尾注「将在远程机器执行」
 *  ——执行面语义变化要落在选择点上，两面（会话内/欢迎页）一个单点注齐。 */
export function ModeMenu({ mode, ariaLabel, onPick, allowPlan = true, leading, remoteRoot }: { mode: SessionMode | null; ariaLabel: string; onPick: (m: SessionMode) => void; allowPlan?: boolean; leading?: { label: string; desc: string; icon: JSX.Element; active: boolean; onPick: () => void }; remoteRoot?: boolean }): JSX.Element {
  const popRef = useRef<HTMLDivElement | null>(null);
  useClampedPopup(true, popRef);
  const modeRows: ModeMenuRow[] = [
    ...(allowPlan
      ? ([
          { m: 'plan' as const, label: msg('chat.mode.label.plan'), desc: msg('chat.mode.desc.plan'), icon: <NotebookPen size={15} strokeWidth={1.75} aria-hidden="true" /> },
          { separator: true },
        ] as ModeMenuRow[])
      : []),
    { m: 'read-only' as const, label: msg('chat.mode.label.readOnly'), desc: msg('chat.mode.desc.readOnly'), icon: <Eye size={15} strokeWidth={1.75} aria-hidden="true" /> },
    { m: 'acceptEdits' as const, label: msg('dir.picker.field.workspaceEdits'), desc: msg('chat.mode.desc.acceptEdits'), icon: <ShieldCheck size={15} strokeWidth={1.75} aria-hidden="true" /> },
    { m: 'full-access' as const, label: msg('settings.permission.fullAccess'), desc: msg('chat.mode.desc.fullAccess') + (remoteRoot === true ? ` · ${remoteModeNote()}` : ''), icon: <Unlock size={15} strokeWidth={1.75} aria-hidden="true" /> },
  ];
  return (
    <div ref={popRef} className="sx-menu-pop pill-pop mode-pop" role="menu" aria-label={ariaLabel}>
      {leading !== undefined && (
        <>
          <button
            type="button"
            role="menuitem"
            className={`mode-item${leading.active ? ' active' : ''}`}
            onClick={leading.onPick}
          >
            <span className="mode-item-icon">{leading.icon}</span>
            <span className="mode-item-body">
              <span className="mode-item-name">{leading.label}</span>
              <span className="mode-item-desc">{leading.desc}</span>
            </span>
          </button>
          <div className="mode-pop-sep" aria-hidden="true" />
        </>
      )}
      {modeRows.map((row, idx) => (
        <div key={'separator' in row ? `sep-${idx}` : row.m} className="mode-pop-group">
          {'separator' in row ? (
            <div className="mode-pop-sep" aria-hidden="true" />
          ) : (
            <button
              type="button"
              role="menuitem"
              className={`mode-item${!row.disabled && mode === row.m ? ' active' : ''}`}
              aria-disabled={row.disabled === true ? true : undefined}
              data-tip={row.disabled === true ? msg('chat.mode.comingSoon') : undefined}
              onClick={() => {
                if (row.disabled === true) return; // 阶段一 plan 置灰:不可选(阶段三 plan-arm 接通)
                onPick(row.m);
              }}
            >
              <span className="mode-item-icon">{row.icon}</span>
              <span className="mode-item-body">
                <span className="mode-item-name">{row.label}</span>
                <span className="mode-item-desc">{row.desc}</span>
              </span>
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** G14.133 权限档统一图标(pill 与菜单同源,自 Chat.tsx 中性外提——权限档图标域归 mode 域):
 *  plan=NotebookPen / read-only=Eye / acceptEdits=ShieldCheck / full-access=Unlock */
export function ModeIcon({ mode, size = 13 }: { mode: 'read-only' | 'acceptEdits' | 'full-access' | 'plan'; size?: number }): JSX.Element {
  const Icon = mode === 'plan' ? NotebookPen : mode === 'read-only' ? Eye : mode === 'acceptEdits' ? ShieldCheck : Unlock;
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" />;
}
