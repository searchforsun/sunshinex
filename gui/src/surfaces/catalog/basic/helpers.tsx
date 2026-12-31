import { Fragment, type CSSProperties, type ReactNode } from 'react';
import { createComponentImplementation } from '@a2ui/react';
import type { ComponentApi } from '@a2ui/web_core';

export type BasicProps = Record<string, unknown>;

export interface BasicRenderArgs {
  props: BasicProps;
  buildChild: (id: string, basePath?: string) => ReactNode;
  accessibilityRef?: (el: Element | null) => void;
  validationErrorsRef?: (el: Element | null) => void;
}

export type BasicView = (args: BasicRenderArgs) => JSX.Element;

export function basicImpl(api: ComponentApi, view: BasicView) {
  return createComponentImplementation(api, (args) => view({
    props: args.props as unknown as BasicProps,
    buildChild: args.buildChild as unknown as (id: string, basePath?: string) => ReactNode,
    accessibilityRef: args.accessibilityRef,
    validationErrorsRef: args.validationErrorsRef,
  }));
}

function refKey(child: unknown, fallback: number): string {
  if (typeof child === 'string') return child;
  if (typeof child === 'object' && child !== null && 'id' in child) return String((child as { id: unknown }).id);
  return String(fallback);
}

export function renderChild(buildChild: (id: string, basePath?: string) => ReactNode, child: unknown): ReactNode {
  if (child === null || child === undefined || child === '') return null;
  if (Array.isArray(child)) {
    return child.map((item, i) => <Fragment key={`${refKey(item, i)}:${i}`}>{renderChild(buildChild, item)}</Fragment>);
  }
  if (typeof child === 'string') return buildChild(child);
  if (typeof child === 'object' && 'id' in child) {
    const ref = child as { id: string; basePath?: string };
    return buildChild(ref.id, ref.basePath);
  }
  return null;
}

export function renderChildren(buildChild: (id: string, basePath?: string) => ReactNode, children: unknown): ReactNode {
  return renderChild(buildChild, Array.isArray(children) ? children : []);
}

export function weightStyle(weight: unknown): CSSProperties | undefined {
  return typeof weight === 'number' && weight > 0 ? { flexGrow: weight } : undefined;
}

export function flexValue(value: unknown): string | undefined {
  if (value === 'start') return 'flex-start';
  if (value === 'end') return 'flex-end';
  if (value === 'center') return 'center';
  if (value === 'spaceBetween') return 'space-between';
  if (value === 'stretch') return 'stretch';
  return undefined;
}

export function Errors({ props, refFn }: { props: BasicProps; refFn?: (el: Element | null) => void }): JSX.Element | null {
  const raw = props.validationErrors;
  const errors = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && x !== '') : [];
  if (errors.length === 0) return null;
  return <div className="sx-a2ui-errors" role="alert" ref={(el) => refFn?.(el)}>{errors.join(' ')}</div>;
}

export function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}
