import { useState } from 'react';
import { Square } from 'lucide-react';
import { Select } from '../components/controls';
import { TipButton } from '../pages/chat/RunFooter';
import { t } from '../i18n';
import { withMinSpin } from '../ui-util';
import type { ExternalSessionOpBody, ExternalSessionView } from '../connection-types';

/**
 * 子智能体卡外置控制条（external-acp P4 T7）：external 行（r.externalAgent 在场）追加的
 * 行内控制面——状态点（session state 映射色）+ mode 下拉（catalog.modes 在场才显）+
 * model 下拉（configOptions 中 category==='model' 的 select 在场才显）+ Stop（cancel）。
 * 动作经父级注入的 runOp（conn.externalSessionOp 包装：成功重拉清单、失败页面横幅，
 * 承诺永不 reject）；在途 loading 沿 loading-feedback 纪律：Stop 原地旋转+禁连点，
 * 下拉一并禁用。纯受控呈现件——view 数据由父级懒拉缓存（key=label 匹配）。
 */

/** session state → 点类（ready=ok 绿 / turn=accent 转圈环 / 其余=基类灰） */
function extStateDotClass(state: ExternalSessionView['state']): string {
  if (state === 'ready') return 'ext-state-ready';
  if (state === 'turn') return 'ext-state-turn';
  return '';
}

export function ExternalAgentStrip({
  view,
  runOp,
}: {
  readonly view: ExternalSessionView;
  /** op 执行面（父持）——成功/失败的善后（清单重拉/错误横幅）在父级，本件只管在途禁用 */
  readonly runOp: (body: ExternalSessionOpBody) => Promise<unknown>;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const run = (body: ExternalSessionOpBody): void => {
    if (busy) return;
    setBusy(true);
    void withMinSpin(runOp(body)).finally(() => setBusy(false));
  };
  const modes = view.catalog.modes;
  const modelOpt = view.catalog.configOptions.find((o) => o.type === 'select' && o.category === 'model');
  const dot = extStateDotClass(view.state);
  return (
    <div className="ext-strip" data-ext-strip={view.key}>
      {/* 会话状态点：ready=绿 / turn=accent 转圈 / starting/cancelling/closing/dead=基类灰 */}
      <span className={dot === '' ? 'tb-status-dot' : `tb-status-dot ${dot}`} aria-hidden="true" />
      {modes !== undefined && modes.availableModes.length > 0 && (
        <Select
          className="ext-strip-dd"
          ariaLabel={`mode ${view.key}`}
          value={modes.currentModeId}
          options={modes.availableModes.map((m) => ({ v: m.id, l: m.name }))}
          disabled={busy}
          noTip
          onChange={(v) => run({ action: 'set', key: view.key, set: { mode: v } })}
        />
      )}
      {modelOpt !== undefined && (modelOpt.options ?? []).length > 0 && (
        <Select
          className="ext-strip-dd"
          ariaLabel={`model ${view.key}`}
          value={String(modelOpt.currentValue)}
          options={(modelOpt.options ?? []).map((o) => ({ v: o.value, l: o.name }))}
          disabled={busy}
          noTip
          onChange={(v) => run({ action: 'set', key: view.key, set: { model: v } })}
        />
      )}
      <TipButton
        label={`stop external ${view.key}`}
        tip={t('Stop', '停止')}
        busy={busy}
        icon={<Square size={14} strokeWidth={2} aria-hidden="true" />}
        onClick={() => run({ action: 'cancel', key: view.key })}
      />
    </div>
  );
}
