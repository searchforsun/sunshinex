import { useId, useState } from 'react';
import { CardApi, ColumnApi, DividerApi, ListApi, ModalApi, RowApi, TabsApi } from '@a2ui/web_core/v1_0';
import { ModalShell } from '../../../components/modal-shell';
import { msg } from '../../../i18n';
import { basicImpl, flexValue, renderChild, renderChildren, weightStyle } from './helpers';

interface TabEntry {
  title?: unknown;
  child?: unknown;
}

export const SUNSHINE_LAYOUT_COMPONENTS = [
  basicImpl(RowApi, ({ props, buildChild }) => (
    <div
      className="sx-a2ui-row"
      style={{ ...weightStyle(props.weight), justifyContent: flexValue(props.justify), alignItems: flexValue(props.align) }}
    >
      {renderChildren(buildChild, props.children)}
    </div>
  )),
  basicImpl(ColumnApi, ({ props, buildChild }) => (
    <div
      className="sx-a2ui-column"
      style={{ ...weightStyle(props.weight), justifyContent: flexValue(props.justify), alignItems: flexValue(props.align) }}
    >
      {renderChildren(buildChild, props.children)}
    </div>
  )),
  basicImpl(ListApi, ({ props, buildChild }) => (
    <div
      className={`sx-a2ui-list sx-a2ui-list-${props.direction === 'horizontal' ? 'horizontal' : 'vertical'}`}
      style={{ ...weightStyle(props.weight), alignItems: flexValue(props.align) }}
    >
      {renderChildren(buildChild, props.children)}
    </div>
  )),
  basicImpl(CardApi, ({ props, buildChild }) => (
    <div className="sx-a2ui-card" style={weightStyle(props.weight)}>
      {renderChild(buildChild, props.child)}
    </div>
  )),
  basicImpl(DividerApi, ({ props }) => (
    <div
      className={`sx-a2ui-divider sx-a2ui-divider-${props.axis === 'vertical' ? 'vertical' : 'horizontal'}`}
      role="separator"
      style={weightStyle(props.weight)}
    />
  )),
  basicImpl(TabsApi, ({ props, buildChild, accessibilityRef }) => {
    const tabs = Array.isArray(props.tabs) ? (props.tabs as TabEntry[]) : [];
    const [active, setActive] = useState(0);
    const baseId = useId();
    if (tabs.length === 0) return <></>;
    const idx = active < tabs.length ? active : 0;
    const activeTab = tabs[idx];
    return (
      <div className="sx-a2ui-tabs" style={weightStyle(props.weight)}>
        <div className="sx-a2ui-tab-bar" role="tablist" ref={(el) => accessibilityRef?.(el)}>
          {tabs.map((tab, i) => (
            <button
              key={`${baseId}-${i}`}
              type="button"
              role="tab"
              className={`sx-a2ui-tab${i === idx ? ' active' : ''}`}
              aria-selected={i === idx}
              aria-controls={`${baseId}-panel`}
              onClick={() => setActive(i)}
            >
              {typeof tab.title === 'string' ? tab.title : ''}
            </button>
          ))}
        </div>
        <div className="sx-a2ui-tab-panel" role="tabpanel" id={`${baseId}-panel`}>
          {activeTab !== undefined ? renderChild(buildChild, activeTab.child) : null}
        </div>
      </div>
    );
  }),
  basicImpl(ModalApi, ({ props, buildChild, accessibilityRef }) => {
    const [open, setOpen] = useState(false);
    const activate = (): void => setOpen(true);
    return (
      <div className="sx-a2ui-modal" style={weightStyle(props.weight)}>
        <div
          className="sx-a2ui-modal-trigger"
          role="button"
          tabIndex={0}
          aria-haspopup="dialog"
          onClick={activate}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            activate();
          }}
        >
          {renderChild(buildChild, props.trigger)}
        </div>
        {open ? (
          <ModalShell title={msg('surfaces.layout.details')} onClose={() => setOpen(false)} portal>
            <div ref={(el) => accessibilityRef?.(el)}>{renderChild(buildChild, props.content)}</div>
          </ModalShell>
        ) : null}
      </div>
    );
  }),
];
