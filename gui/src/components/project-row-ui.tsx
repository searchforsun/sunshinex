import { useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { t } from '../i18n';

/** 项目行 UI 原子件中性单点（原落 sidebar/project-menu-util.tsx；Q 类目录级互引收敛 2026-12-08
 *  ——settings/project-picker/welcome/pages 五域消费面直连中性 components，sidebar 域内
 *  SessionRow/设备信息卡同源组合，消费域→sidebar 零反向边）。 */

/** 添加工作区图标(2026-10-22 用户裁定定稿):正常文件夹(带页耳)右上角截断,+ 填充缺口,
 *  + 上侧与文件夹图标上侧(页耳顶 y=3)齐平 */
export function FolderAddIcon({ size = 16, strokeWidth = 1.75 }: { size?: number; strokeWidth?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M22 10.5V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.93a2 2 0 0 1 1.66.89L10.25 5.5a2 2 0 0 0 1.66.9H13" />
      <path d="M18.75 1.5v5.5" />
      <path d="M15.5 4.25h6.5" />
    </svg>
  );
}

/** 附加面板 + 钮图标(2026-10-23 用户裁定:沿用新建项目图标同款笔形——圆帽粗描 SVG,
 *  退役文本字符「+」;居中十字,stroke 2 与 FolderAddIcon 同语言) */
export function PlusAddIcon({ size = 16, strokeWidth = 2 }: { size?: number; strokeWidth?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 5.5v13" />
      <path d="M5.5 12h13" />
    </svg>
  );
}

/** 统一远程状态标(2026-12-07 用户裁定「状态图标+文字,三处一致」):●已连接 / ○已断开 /
 *  ○连接中 / ⨯连接失败——设置页主机卡前侧、会话 hover 设备行右侧、设备下拉行右侧同款。
 *  title 透传=状态点悬停看最近原因(池观测 lastError)。 */
export function RemoteStatusBadge({ state, title }: { state: 'ready' | 'idle' | 'connecting' | 'error'; title?: string }): JSX.Element {
  const meta = state === 'ready'
    ? { ch: '●', cls: 'is-ready', text: t('Connected', '已连接') }
    : state === 'connecting'
      ? { ch: '○', cls: 'is-idle', text: t('Connecting', '连接中') }
      : state === 'error'
        ? { ch: '⨯', cls: 'is-error', text: t('Connect failed', '连接失败') }
        : { ch: '○', cls: 'is-idle', text: t('Disconnected', '已断开') };
  return (
    <span className={`sx-remote-status ${meta.cls}`} title={title}>
      <span className={`dp-src-dot ${meta.cls}`} aria-hidden="true">{meta.ch}</span>
      <span>{meta.text}</span>
    </span>
  );
}

/** 复制钮单点(悬浮卡/删除弹窗引用行共用;2026-12-08 用户裁定「每行一个框,右侧加上复制图标」):
 *  点击写剪贴板,✓ 回显 2s 自复位 */
export function CardCopy(props: { text: string; label: string }): JSX.Element {
  const [ok, setOk] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const copy = (): void => {
    void navigator.clipboard
      ?.writeText(props.text)
      .then(() => {
        setOk(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setOk(false), 2000);
      })
      .catch(() => undefined);
  };
  return (
    <button
      type="button"
      className="sx-sess-card-copy"
      aria-label={props.label}
      data-tip={props.label}
      onClick={(e) => {
        e.stopPropagation();
        copy();
      }}
    >
      {ok ? <Check size={14} strokeWidth={2.25} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
    </button>
  );
}
