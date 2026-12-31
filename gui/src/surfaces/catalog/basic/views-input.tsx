import { useMemo, useState } from 'react';
import { ButtonApi, CheckBoxApi, ChoicePickerApi, DateTimeInputApi, SliderApi, TextFieldApi } from '@a2ui/web_core/v1_0';
import { t } from '../../../i18n';
import { useSurfaceHost, useSurfaceInteraction } from '../../host-bridge';
import { basicImpl, Errors, renderChild, weightStyle, type BasicProps } from './helpers';

function stringOf(props: BasicProps, key: string): string {
  const value = props[key];
  return typeof value === 'string' ? value : '';
}

function numberOf(props: BasicProps, key: string, fallback: number): number {
  const value = props[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function boolOf(props: BasicProps, key: string): boolean {
  return props[key] === true;
}

function setProp(props: BasicProps, key: string, value: unknown): void {
  const setter = props[`set${key.charAt(0).toUpperCase()}${key.slice(1)}`];
  if (typeof setter === 'function') (setter as (v: unknown) => void)(value);
}

interface OptionEntry {
  label?: unknown;
  value?: unknown;
}

export const SUNSHINE_INPUT_COMPONENTS = [
  basicImpl(ButtonApi, ({ props, buildChild, accessibilityRef, validationErrorsRef }) => {
    const host = useSurfaceHost();
    const interaction = useSurfaceInteraction();
    const variant = props.variant === 'primary' || props.variant === 'borderless' ? props.variant : 'default';
    const readOnly = host.readOnly || interaction.readOnly;
    const disabled = props.isValid === false || readOnly || interaction.pending;
    const readOnlyTip = readOnly ? t('Actions are unavailable in read-only view', '只读视图下不可执行交互操作') : undefined;
    const action = props.action;
    return (
      <div className="sx-a2ui-button-wrap" style={weightStyle(props.weight)} {...(readOnlyTip !== undefined ? { 'data-tip': readOnlyTip } : {})}>
        <button
          type="button"
          className={`sx-a2ui-button sx-a2ui-button-${variant}`}
          ref={(el) => accessibilityRef?.(el)}
          disabled={disabled}
          aria-busy={interaction.pending || undefined}
          onClick={() => {
            if (disabled || typeof action !== 'function') return;
            void (action as () => Promise<void> | void)();
          }}
        >
          {renderChild(buildChild, props.child)}
        </button>
        <Errors props={props} refFn={validationErrorsRef} />
      </div>
    );
  }),
  basicImpl(TextFieldApi, ({ props, accessibilityRef, validationErrorsRef }) => {
    const variant = props.variant === 'longText' || props.variant === 'number' || props.variant === 'obscured' ? props.variant : 'shortText';
    const label = stringOf(props, 'label');
    const value = stringOf(props, 'value');
    const placeholder = stringOf(props, 'placeholder');
    const common = {
      ref: (el: Element | null) => accessibilityRef?.(el),
      'aria-label': label,
      value,
      placeholder,
      onChange: (e: { target: { value: string } }) => setProp(props, 'value', e.target.value),
      className: 'sx-a2ui-input',
    };
    return (
      <label className="sx-a2ui-field" style={weightStyle(props.weight)}>
        {label !== '' && <span className="sx-a2ui-field-label">{label}</span>}
        {variant === 'longText'
          ? <textarea {...common} rows={3} />
          : <input {...common} type={variant === 'obscured' ? 'password' : variant === 'number' ? 'number' : 'text'} />}
        <Errors props={props} refFn={validationErrorsRef} />
      </label>
    );
  }),
  basicImpl(CheckBoxApi, ({ props, accessibilityRef, validationErrorsRef }) => {
    const label = stringOf(props, 'label');
    return (
      <label className="sx-a2ui-checkbox" style={weightStyle(props.weight)}>
        <input
          type="checkbox"
          ref={(el) => accessibilityRef?.(el)}
          checked={boolOf(props, 'value')}
          onChange={(e) => setProp(props, 'value', e.target.checked)}
        />
        <span>{label}</span>
        <Errors props={props} refFn={validationErrorsRef} />
      </label>
    );
  }),
  basicImpl(ChoicePickerApi, ({ props, accessibilityRef, validationErrorsRef }) => {
    const multiple = props.variant === 'multipleSelection';
    const options = Array.isArray(props.options) ? (props.options as OptionEntry[]) : [];
    const value = Array.isArray(props.value) ? props.value.filter((x): x is string => typeof x === 'string') : [];
    const [query, setQuery] = useState('');
    const visible = useMemo(
      () => options.filter((o) => stringOf(o as unknown as BasicProps, 'label').toLowerCase().includes(query.toLowerCase())),
      [options, query],
    );
    const label = stringOf(props, 'label');
    const display = props.displayStyle === 'chips' ? 'chips' : 'checkbox';
    const toggle = (v: string): void => {
      if (multiple) setProp(props, 'value', value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
      else setProp(props, 'value', value.includes(v) ? [] : [v]);
    };
    return (
      <div className="sx-a2ui-choice" style={weightStyle(props.weight)}>
        {label !== '' && <span className="sx-a2ui-field-label">{label}</span>}
        {boolOf(props, 'filterable') && <input className="sx-a2ui-input" aria-label={t('Filter options', '筛选选项')} value={query} onChange={(e) => setQuery(e.target.value)} />}
        <div className={`sx-a2ui-choice-options sx-a2ui-choice-${display}`} role="group" ref={(el) => accessibilityRef?.(el)}>
          {visible.map((opt, i) => {
            const rawValue = opt.value;
            const optValue = typeof rawValue === 'string' ? rawValue : String(i);
            const optLabel = typeof opt.label === 'string' ? opt.label : '';
            const checked = value.includes(optValue);
            return (
              <button
                key={optValue}
                type="button"
                className={`sx-a2ui-choice-item${checked ? ' active' : ''}`}
                aria-pressed={checked}
                onClick={() => toggle(optValue)}
              >
                {optLabel}
              </button>
            );
          })}
        </div>
        <Errors props={props} refFn={validationErrorsRef} />
      </div>
    );
  }),
  basicImpl(SliderApi, ({ props, accessibilityRef, validationErrorsRef }) => {
    const min = numberOf(props, 'min', 0);
    const max = numberOf(props, 'max', 100);
    const value = numberOf(props, 'value', min);
    const steps = typeof props.steps === 'number' && props.steps > 0 ? props.steps : undefined;
    const step = steps !== undefined && max > min ? (max - min) / steps : 'any';
    const label = stringOf(props, 'label');
    return (
      <label className="sx-a2ui-field sx-a2ui-slider" style={weightStyle(props.weight)}>
        {label !== '' && <span className="sx-a2ui-field-label">{label}</span>}
        <input
          type="range"
          ref={(el) => accessibilityRef?.(el)}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => setProp(props, 'value', Number(e.target.value))}
        />
        <span className="sx-a2ui-slider-value">{String(value)}</span>
        <Errors props={props} refFn={validationErrorsRef} />
      </label>
    );
  }),
  basicImpl(DateTimeInputApi, ({ props, accessibilityRef, validationErrorsRef }) => {
    const enableDate = boolOf(props, 'enableDate');
    const enableTime = boolOf(props, 'enableTime');
    const type = enableDate && enableTime ? 'datetime-local' : enableTime ? 'time' : 'date';
    const value = stringOf(props, 'value');
    const label = stringOf(props, 'label');
    const inputValue = type === 'datetime-local' && value.length > 16 ? value.slice(0, 16) : value;
    return (
      <label className="sx-a2ui-field" style={weightStyle(props.weight)}>
        {label !== '' && <span className="sx-a2ui-field-label">{label}</span>}
        <input
          className="sx-a2ui-input"
          type={type}
          ref={(el) => accessibilityRef?.(el)}
          value={inputValue}
          min={stringOf(props, 'min') || undefined}
          max={stringOf(props, 'max') || undefined}
          onChange={(e) => setProp(props, 'value', e.target.value)}
        />
        <Errors props={props} refFn={validationErrorsRef} />
      </label>
    );
  }),
];
