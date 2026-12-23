import { describe, expect, test } from 'vitest';
import { fileLabelOf, parseSkillResult, splitWaitReceipts, taskOpNameOf, toolTargetOf, waitClassOf } from './tool-entry-data';
import { zhToolName } from '../../tool-names';

/** task_stop 折叠行任务名解析（2026-11-17 用户实测「停止行显示命令原文,不是后台任务名称」+
 *  「taskid 不对(带 task 前缀)」三修回归）：人名(purpose/转录映射)优先→回执 label 兜底;
 *  taskId「task 」前缀剥除归一(resolveId 容错同拍) */
describe('taskOpNameOf', () => {
  // 回执现行格式(2026-11-17 根治):「<id> stopped — <label>」;2026-12-08 统一 id 后旧形「task <id> stopped (label)」兜底退役
  const receipt = 'task_0aa11bb2-cc33-4d44-9e55-ff6677889900 stopped — find / -name "x.jar" 2>/dev/null | head';
  const stopId = 'task_0aa11bb2-cc33-4d44-9e55-ff6677889900';

  test('task_stop：taskAgentOf purpose 人名优先——命令原文回执 label 不再当任务名示出', () => {
    const name = taskOpNameOf('task_stop', { taskId: stopId }, receipt, () => 'find-name-swift', (id) =>
      id === stopId ? { name: '查找 swift framework JsonForm 类定义', kind: 'exec' } : undefined,
    );
    expect(name).toBe('查找 swift framework JsonForm 类定义');
  });

  test('task_stop：「task <id>」前缀照抄形态剥除归一——映射与回执正则按裸 id 命中', () => {
    const name = taskOpNameOf('task_stop', { taskId: `task ${stopId}` }, receipt, undefined, (id) =>
      id === stopId ? { name: '查找 swift framework JsonForm 类定义', kind: 'exec' } : undefined,
    );
    expect(name).toBe('查找 swift framework JsonForm 类定义');
  });

  test('task_stop：新格式回执「<id> stopped — <任务名>」直接出任务名', () => {
    const name = taskOpNameOf('task_stop', { taskId: stopId }, `${stopId} stopped — 查找 swift framework JsonForm 类定义`, undefined);
    expect(name).toBe('查找 swift framework JsonForm 类定义');
  });

  test('task_stop：无名 exec（无 purpose 映射）回执 label 兜底', () => {
    const name = taskOpNameOf('task_stop', { taskId: stopId }, receipt, undefined);
    expect(name).toBe('find / -name "x.jar" 2>/dev/null | head');
  });

  test('非 task_stop 工具走 taskNameOf 链；缺解析器回落裸 id', () => {
    expect(taskOpNameOf('get_task', { taskId: 't-1' }, '', () => '架构评审')).toBe('架构评审');
    expect(taskOpNameOf('get_task', { taskId: 't-1' }, '', undefined)).toBe('t-1');
    expect(taskOpNameOf('task_stop', {}, receipt, undefined)).toBeUndefined();
  });
});


/** 折叠行路径相对化(2026-11-19 用户实测「相对路径怎么还是渲染成了绝对路径」):Windows 根路径的
 *  反斜杠归一正则曾写成 /\\/(匹配双反斜杠),实际单反斜杠路径永不命中→回显绝对路径 */
describe('fileLabelOf 根相对化', () => {
  test('Windows 反斜杠绝对路径 → 根相对目录(单反斜杠也归一)', () => {
    expect(fileLabelOf(String.raw`D:\project\bi-kronos-internals\src\main\java\A.java`, String.raw`D:\project\bi-kronos-internals`)).toEqual({
      base: 'A.java',
      dir: 'src/main/java/',
    });
  });

  test('正斜杠绝对路径/根尾斜杠/根目录文件', () => {
    expect(fileLabelOf('D:/repo/src/a.ts', 'D:/repo/')).toEqual({ base: 'a.ts', dir: 'src/' });
    expect(fileLabelOf(String.raw`D:\repo\a.ts`, String.raw`D:\repo`)).toEqual({ base: 'a.ts', dir: '' });
  });

  test('POSIX 根(linux/macos)同样相对化', () => {
    expect(fileLabelOf('/home/u/proj/src/a.ts', '/home/u/proj')).toEqual({ base: 'a.ts', dir: 'src/' });
    expect(fileLabelOf('/Users/u/proj/a.ts', '/Users/u/proj/')).toEqual({ base: 'a.ts', dir: '' });
  });

  test('根外路径保持原样(不误剥)', () => {
    expect(fileLabelOf('E:/other/x.md', 'D:/repo')).toEqual({ base: 'x.md', dir: 'E:/other/' });
  });
});


/** create_scheduled_task（2026-11-21 用户实测「工具没有特殊图标和 i18n」）：工具行双语名 +
 *  目标取入参 name（任务名），不再露原始 snake_case 名；图标映射在 tool-entry-icon（Clock） */
describe('create_scheduled_task 工具行', () => {
  test('zhToolName 双语化（不再是原始工具名）；target=任务名', () => {
    const label = zhToolName('create_scheduled_task');
    expect(label).not.toBe('create_scheduled_task');
    expect(label).toMatch(/^(Create scheduled task|创建定时任务)$/);
    expect(toolTargetOf('create_scheduled_task', { name: '晨间巡检' })).toBe('晨间巡检');
    expect(toolTargetOf('create_scheduled_task', {})).toBeUndefined();
  });
});

describe('waitClassOf(2026-12-07 用户裁定「区分等待后台命令/等待子智能体」)', () => {
  const res = (m: Record<string, { kind?: string } | undefined>) => (id: string) => m[id];

  test('显式数组全类判定:全 exec=exec、全 spawn=agent、混类/不可辨混合=mixed、无一可辨=unknown、非数组=any', () => {
    const r = res({ 't1': { kind: 'exec' }, 't2': { kind: 'exec' }, 's1': { kind: 'subagent' }, 's2': { kind: undefined } });
    expect(waitClassOf(['t1', 't2'], r)).toBe('exec');
    expect(waitClassOf(['s1'], r)).toBe('agent');
    expect(waitClassOf(['s1', 's2'], r)).toBe('agent'); // spawn 旧映射无 kind=子智能体
    expect(waitClassOf(['t1', 's1'], r)).toBe('mixed');
    expect(waitClassOf(['t1', 'ghost'], r)).toBe('mixed'); // 可辨+不可辨混合
    expect(waitClassOf(['ghost'], r)).toBe('unknown');
    expect(waitClassOf(null, r)).toBe('any');
    expect(waitClassOf(undefined, r)).toBe('any');
    expect(waitClassOf([], r)).toBe('any');
    expect(waitClassOf(['t1'], undefined)).toBe('unknown'); // 无解析器(桩面)回落泛称
  });
});

describe('splitWaitReceipts(2026-12-07 用户实测「两个任务要分开展开详情」)', () => {
  const receipt = [
    'all target tasks finished (2)',
    'echo-a-20261207T1 (exec) done, exit 0 — 后台任务A: 4秒耗时',
    'start: 22:18:05',
    '[exit 0]',
    'echo-b-20261207T2 (exec) done, exit 0 — 后台任务B: 8秒耗时',
    'task-B done: 22:18:13',
    '[exit 0]',
  ].join('\n');

  test('按 `<id> (` 行锚逐块拆分:块尾=下一锚前,各块含头行与输出尾', () => {
    const map = splitWaitReceipts(receipt, ['echo-a-20261207T1', 'echo-b-20261207T2']);
    expect(map.get('echo-a-20261207T1')).toBe([
      'echo-a-20261207T1 (exec) done, exit 0 — 后台任务A: 4秒耗时',
      'start: 22:18:05',
      '[exit 0]',
    ].join('\n'));
    expect(map.get('echo-b-20261207T2')).toBe([
      'echo-b-20261207T2 (exec) done, exit 0 — 后台任务B: 8秒耗时',
      'task-B done: 22:18:13',
      '[exit 0]',
    ].join('\n'));
  });

  test('未现身的 id 不入 Map(运行态/异常面退非展开行);头行不入任何块', () => {
    const map = splitWaitReceipts(receipt, ['echo-a-20261207T1', 'ghost']);
    expect(map.has('echo-a-20261207T1')).toBe(true);
    expect(map.has('ghost')).toBe(false);
    expect([...map.values()].join('\n')).not.toContain('all target tasks finished');
    expect(splitWaitReceipts('', ['x']).size).toBe(0);
  });
});


describe('parseSkillResult(技能回执元数据拆段)', () => {
  test('新头(Description/Directory/File)拆出 meta 与正文', () => {
    const r = parseSkillResult([
      '[Skill] Cuckoo (id=cuckoo v=0.1.0)',
      'Description: 领域助手',
      'Directory: C:/skills/cuckoo',
      'File: C:/skills/cuckoo/SKILL.md',
      'Metadata: {"kind":"prompt","params":{"source":"learned"}}',
      '',
      '# Cuckoo',
      '正文',
    ].join('\n'));
    expect(r.meta).toMatchObject({ name: 'Cuckoo', id: 'cuckoo', version: '0.1.0', description: '领域助手', directory: 'C:/skills/cuckoo', file: 'C:/skills/cuckoo/SKILL.md', metadata: { kind: 'prompt', params: { source: 'learned' } } });
    expect(r.body).toBe('# Cuckoo\n正文');
  });
  test('旧头无元数据列:首行+Directory 仍可解析,无法识别整串回落原文', () => {
    const old = parseSkillResult(['[Skill] S (id=s v=1.0.0)', 'Directory: /p/s', '', 'body'].join('\n'));
    expect(old.meta).toMatchObject({ name: 'S', id: 's', version: '1.0.0', directory: '/p/s' });
    expect(old.body).toBe('body');
    expect(parseSkillResult('plain text').meta).toBeNull();
  });
});
