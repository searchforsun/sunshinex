import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { t } from '../i18n';

/** 弹窗壳/表单行中性单点（原落 settings/components.tsx；Q 类目录级互引收敛——
 *  sidebar/project-picker/pages/mobile-expose 五域消费面直连中性 components，settings 域内
 *  EditorModal 同源组合，settings→侧域零反向边）。 */

/** 当前挂载的 ModalShell 栈（后开者居尾）：Esc 仅关闭最上层弹窗，嵌套编辑/预览弹窗不连坐父弹窗 */
const modalStack: symbol[] = [];

/** ModalField props:label(+hint)标签行 + 控件行(纵向两段;hint 可选=字段说明,同主设置面
 *  desc 语义)。纯容器:children 原样透传(输入/Select/textarea 全由消费方持 aria-label 与
 *  受控态),零逻辑 */
interface ModalFieldProps {
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  /** 标签行右侧动作槽（如键值列表的「+ 新增」钮——上提节省一行纵向空间；可选） */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

/** 弹窗表单行(弹窗内容对齐主设置面 SettingsForm 卡+行形态):每字段=
 *  标签行(label+hint,字级对齐 .sx-setting-label/.sx-setting-desc)+控件行;行距/分隔线由
 *  app.css 追加段(.sx-modal-field-*)承接,四编辑弹窗(MCP/Agents/Plugins/Providers)
 *  统一消费 */
export function ModalField({ label, hint, action, children }: ModalFieldProps): JSX.Element {
  return (
    <div className="sx-modal-field">
      <div className="sx-modal-field-label">
        <span className="sx-modal-field-name">{label}</span>
        {hint !== undefined && <span className="sx-modal-field-hint">{hint}</span>}
        {action !== undefined && <span className="sx-modal-field-action">{action}</span>}
      </div>
      {children}
    </div>
  );
}

/** 模态壳单点（D96 收敛：EditorModal/rewind-confirm/SkillPreviewModal 三份手写壳——backdrop+
 *  role=dialog/aria-modal/tabIndex=-1+挂载落焦+document keydown 捕获 Esc→stopPropagation→onClose
 *  +header(h3) 各持一份，仅 footer/修饰类/portal/头部动作不同）。Esc 恒走 onClose；遮罩点击同走
 *  onClose 但可经 backdropClose=false 关闭（「编辑性弹窗不点外关」——EditorModal
 *  全族传 false,误触空白不丢已填表单;确认/预览弹窗缺省 true 原行为不变）。
 *  （busy 守卫面以守卫过的回调注入即原语义）；Esc preventDefault 随壳恒带（capture 段截断壳层
 *  「Esc 回会话态」语义不变）；挂载落焦内置（简单落焦，不做完整焦点陷阱） */
export function ModalShell(props: {
  readonly title: string;
  /** 标题图标（远程访问弹窗：标题前置图标；可选——缺省无图标零影响） */
  readonly titleIcon?: ReactNode;
  readonly onClose: () => void;
  readonly children?: ReactNode;
  /** 修饰类（sx-editor-modal 后置——sx-turn-confirm/sx-skill-preview 尺寸覆写面） */
  readonly modifier?: string;
  /** createPortal 到 body（rewind 面原形态；缺省就地渲染） */
  readonly portal?: boolean;
  /** 头部动作槽（× 之前——SkillPreview 复制钮位） */
  readonly headerActions?: ReactNode;
  /** 头部 × 钮（rewind 三按钮面原无 ×）；缺省 true */
  readonly closeButton?: boolean;
  /** 点空白（遮罩）关闭；缺省 true。编辑性弹窗传 false（误触不丢表单） */
  readonly backdropClose?: boolean;
  /** 遮罩附加类（嵌套弹窗层级/配色钩子；缺省无） */
  readonly backdropModifier?: string;
}): JSX.Element {
  const { title, titleIcon, onClose, children, modifier, portal = false, headerActions, closeButton = true, backdropClose = true, backdropModifier } = props;
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const modalToken = useRef<symbol>(Symbol('modal'));
  useEffect(() => {
    dialogRef.current?.focus(); // 焦点落对话框(简单落焦;jsdom/真浏览器同径)
  }, []);
  /** 打开中的模态栈：嵌套弹窗（如大文本域展开预览）Esc 只关最上层，父弹窗不连坐关闭 */
  useEffect(() => {
    const token = modalToken.current;
    modalStack.push(token);
    return () => {
      const idx = modalStack.lastIndexOf(token);
      if (idx >= 0) modalStack.splice(idx, 1);
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      if (modalStack[modalStack.length - 1] !== modalToken.current) return;
      e.stopPropagation();
      e.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const shell = (
    <div className={`sx-editor-modal-backdrop${backdropModifier !== undefined ? ` ${backdropModifier}` : ''}`} onClick={backdropClose ? onClose : undefined}>
      <div
        ref={dialogRef}
        className={`sx-editor-modal${modifier !== undefined ? ` ${modifier}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="sx-editor-modal-head">
          <h3>{titleIcon}{title}</h3>
          <span className="sx-modal-head-actions">{headerActions}</span>
          {closeButton && (
            <button type="button" className="sx-editor-modal-close" aria-label={t('Close', '关闭')} onClick={onClose}>
              ×
            </button>
          )}
        </header>
        {children}
      </div>
    </div>
  );
  return portal ? createPortal(shell, document.body) : shell;
}
