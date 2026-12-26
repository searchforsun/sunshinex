import { describe, expect, it } from 'vitest';
import { augmentGuiLocalCommands, isGuiLocalCommand, knownSlashCommandNames } from './use-command-palette';

/** GUI 本地命令并入 /commands 载荷锚（2026-12-26 用户报障「/btw /side 怎么没有」）：
 *  /btw /side 为客户端拦截面命令，daemon 清单不含——渲染面增广入功能段（/compact 前）
 *  并置 supported/freeText（面板展示与提交门控两消费面同源）。 */

describe('augmentGuiLocalCommands', () => {
  it('并入 /btw /side 于功能段（/compact 前），置 supported+freeText，描述兜底', () => {
    const d = augmentGuiLocalCommands({
      commands: ['/init', '/goal', '/compact', '/status', '/memory'],
      descriptions: { init: 'analyze the project and write AGENTS.md' },
      supported: ['/init', '/goal', '/compact', '/status', '/memory'],
      argless: ['/status'],
      freeText: ['/compact'],
    });
    expect(d.commands).toEqual(['/init', '/goal', '/btw', '/side', '/compact', '/status', '/memory']);
    expect(d.supported).toContain('/btw');
    expect(d.supported).toContain('/side');
    expect(d.freeText).toContain('/btw');
    expect(d.freeText).toContain('/side');
    expect(d.argless).toEqual(['/status']);
    expect(d.descriptions.btw).toBe('quick questions in a side session');
  });

  it('knownSlashCommandNames: GUI 本地命令不入芯片注册（/btw /side 按普通文本走,用户报障「chip 渲染不对」）', () => {
    expect(knownSlashCommandNames(['/init', '/btw', '/side', '/compact'])).toEqual(['/init', '/compact']);
    expect(knownSlashCommandNames(['/status'])).toEqual(['/status']);
    // /goal 不入芯片注册：用户气泡呈普通文本（2026-12-26 用户裁定「第一轮有用户气泡」）
    expect(knownSlashCommandNames(['/goal', '/plan'])).toEqual(['/plan']);
  });

  it('isGuiLocalCommand: /btw /side 判真(输入框/气泡纯文本,无 ⌘ 小图标),其余命令判假', () => {
    expect(isGuiLocalCommand('btw')).toBe(true);
    expect(isGuiLocalCommand('SIDE')).toBe(true);
    expect(isGuiLocalCommand('init')).toBe(false);
    expect(isGuiLocalCommand('status')).toBe(false);
  });

  it('已含 /btw（未来 daemon 收编）零重复；无 freeText 载荷（旧 daemon）照样补齐', () => {
    const d = augmentGuiLocalCommands({
      commands: ['/btw', '/compact'],
      descriptions: {},
      supported: ['/btw'],
    });
    expect(d.commands).toEqual(['/btw', '/side', '/compact']);
    expect(d.supported).toEqual(['/btw', '/side']);
    expect(d.freeText).toEqual(['/btw', '/side']); // 旧 daemon 无 freeText 载荷=两命令齐补
  });
});
