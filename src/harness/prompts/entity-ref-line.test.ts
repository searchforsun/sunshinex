import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTITY_REF_LINE, IMAGE_PLACEMENT_LINE, stableSegmentOf } from './shared';

const FILE_PATH_SENTINEL = 'When referencing a file in your reply';

test('stableSegmentOf: ENTITY_REF_LINE 紧随 IMAGE_PLACEMENT_LINE，且全英文单语、相邻调用逐字节稳定', () => {
  const a = stableSegmentOf({ contextRoot: '/x' });
  const b = stableSegmentOf({ contextRoot: '/x' });
  assert.equal(a, b, '稳定段逐字节确定性（前缀缓存不变量）');
  const lines = a.split('\n');
  assert.equal(lines.indexOf(ENTITY_REF_LINE), lines.indexOf(IMAGE_PLACEMENT_LINE) + 1);
  assert.ok(!/[\u4e00-\u9fa5]/.test(ENTITY_REF_LINE), '提示词恒英文单语');
  // 2026-12-10 六轮(用户裁定「不要那么细,不要给出示例,只说通用和抽象的概念即可」):
  // 六种 [Name](kind:…) 示例枚举退役,抽象规则(<kind>:<id> 统一目标形)+kind 词表替位
  assert.ok(
    ENTITY_REF_LINE.includes('session/sunx/channel/group/subagent/team/member/board/bg/skill/cmd'),
    'kind 词表完整在场（十一协议令牌,通用规则的数据源）',
  );
  assert.ok(ENTITY_REF_LINE.includes('<kind>:<id>'), '统一抽象目标形 <kind>:<id> 在场（替逐类示例）');
  // 2026-12-09 三轮精简锚:纯协议契约——会话不用磁盘路径表达(路径=文件,协议才是实体)
  assert.ok(!ENTITY_REF_LINE.includes('for example'), '不保留具体示例路径（砍示例,防误导）');
  assert.ok(!ENTITY_REF_LINE.includes('](C:/') && !ENTITY_REF_LINE.includes('](/'), '会话引用不带磁盘路径目标');
  // id→源文件取回路径必须明示(2026-12-09 用户裁定「别只知道 id,不知道怎么获取源文件」;
  // 三轮补「可能设置了自定义文件地址」:取回指引引用稳定段的容器事实行,不写死 ~/.sunshinex)
  assert.ok(ENTITY_REF_LINE.includes('glob the entity data containers'), 'id→源文件 glob 取回指引在场(引用容器事实行)');
  // 2026-12-10 四轮锚(用户实测:团队实体不在四容器按 <id>.jsonl 命名,「glob 容器」对团队不成立):
  // 团队取回指引=会话数据域 teams/<session_id>/(board.json);且「每次提及一律 chip(表格/状态行在内)」
  // 祈使句在场(用户反馈:模型知道规则却把团队/成员/任务写成纯文本反引号)
  assert.ok(ENTITY_REF_LINE.includes('teams/<session_id>/'), '团队取回指引=会话数据域 teams/<session_id>/(实测布局)');
  assert.ok(ENTITY_REF_LINE.includes('board.json'), '团队板文件名在场');
  // 2026-12-10 五/六轮锚(「作用还包括识别和提及」+「语境细分也是细面」):双向同形一句收口,
  // 不列举语境(表格/状态行/同形括号注退役)
  assert.ok(ENTITY_REF_LINE.includes('in your replies and user messages alike'), '双向同形抽象句在场(替语境括号注)');
  assert.ok(ENTITY_REF_LINE.length < 550, `行长精简受控（实际 ${ENTITY_REF_LINE.length} 字符）`);
});

test('stableSegmentOf: 容器事实行随 containers 槽插入(dataDirLine 槽位之后,FILE_PATH 之前);缺席不落行', () => {
  const base = stableSegmentOf({ contextRoot: '/x' });
  const withContainers = stableSegmentOf({ contextRoot: '/x', containers: 'Entity data containers: projects /p · sunx /s' });
  const lines = withContainers.split('\n');
  const idx = lines.findIndex((l) => l.startsWith('Entity data containers:'));
  assert.ok(idx > 0, '容器事实行在场');
  assert.ok((lines[idx - 1] ?? '').startsWith('Current working directory'), '位于工作目录行之后');
  assert.ok((lines[idx + 1] ?? '').startsWith(FILE_PATH_SENTINEL), '紧邻文件引用行(既有槽位零漂移)');
  // 缺席=旧行为逐字节不变(直调纯函数的 golden 测试不受运行时环境污染)
  assert.equal(stableSegmentOf({ contextRoot: '/x', containers: undefined }), base);
});
