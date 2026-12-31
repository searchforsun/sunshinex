import { t } from '../../i18n';

/** 流式/懒加载占位：与 Mermaid 草稿态同形的转圈占位（无文案，容器尺寸稳定避免跳变）。 */
export function SurfaceLoading(): JSX.Element {
  return (
    <div className="sx-surface-loading" role="status" aria-label={t('Loading interface...', '正在加载界面...')}>
      <svg className="sx-surface-spin" viewBox="0 0 24 24" aria-hidden="true">
        <circle className="sx-surface-spin-track" cx="12" cy="12" r="10" />
        <circle className="sx-surface-spin-arc" cx="12" cy="12" r="10" />
      </svg>
    </div>
  );
}
