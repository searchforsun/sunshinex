import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SecretInput, Select } from './controls';
import { setLanguage } from '../i18n';

/** controls 固定文案迁语义 key（产品语言 P1）：Select 筛选占位/空态行、SecretInput 显隐 aria
 *  两语言渲染钉住；空态行断言的是规范值「无句号」（'No matches'/'无匹配结果'）——
 *  迁移前旧值带句号，此组断言迁移前红、迁移后绿（TDD RED 信号落点） */
describe('controls 固定文案经 msg() 语义 key', () => {
  beforeEach(() => setLanguage('en'));

  it('filterable Select（zh）：筛选占位与空态行渲染规范值', () => {
    setLanguage('zh');
    render(<Select filterable value="a" onChange={() => {}} options={[{ v: 'a', l: 'A' }]} ariaLabel="demo" />);
    fireEvent.click(screen.getByRole('button', { name: 'demo' }));
    const filterInput = screen.getByPlaceholderText('筛选');
    expect(filterInput).toBeTruthy();
    fireEvent.change(filterInput, { target: { value: 'zz' } });
    expect(screen.getByText('无匹配结果')).toBeTruthy();
  });

  it('filterable Select（en）：Filter 占位与无句号空态行', () => {
    render(<Select filterable value="a" onChange={() => {}} options={[{ v: 'a', l: 'A' }]} ariaLabel="demo" />);
    fireEvent.click(screen.getByRole('button', { name: 'demo' }));
    const filterInput = screen.getByPlaceholderText('Filter');
    expect(filterInput).toBeTruthy();
    fireEvent.change(filterInput, { target: { value: 'zz' } });
    expect(screen.getByText('No matches')).toBeTruthy();
    expect(screen.queryByText('No matches.')).toBeNull();
  });

  it('SecretInput 显隐 aria（en/zh）：Show/Hide 与 显示/隐藏 随语言与状态切换', () => {
    render(<SecretInput value="k" onChange={() => {}} ariaLabel="api key" />);
    expect(screen.getByRole('button', { name: 'Show api key' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show api key' }));
    expect(screen.getByRole('button', { name: 'Hide api key' })).toBeTruthy();

    setLanguage('zh');
    render(<SecretInput value="k" onChange={() => {}} ariaLabel="密钥" />);
    expect(screen.getByRole('button', { name: '显示 密钥' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '显示 密钥' }));
    expect(screen.getByRole('button', { name: '隐藏 密钥' })).toBeTruthy();
  });
});
