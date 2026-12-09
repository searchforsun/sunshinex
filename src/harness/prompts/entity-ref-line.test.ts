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
  for (const needle of ['session:', 'sunx:', 'channel:', 'group:', 'subagent:', 'member:', 'team:', 'board:', 'bg:']) {
    assert.ok(ENTITY_REF_LINE.includes(needle), `应包含关键契约标记 ${needle}`);
  }
  // 2026-12-09 三轮精简锚:纯协议契约——会话不用磁盘路径表达(路径=文件,协议才是实体)
  assert.ok(!ENTITY_REF_LINE.includes('for example'), '不保留具体示例路径（砍示例,防误导）');
  assert.ok(!ENTITY_REF_LINE.includes('](C:/') && !ENTITY_REF_LINE.includes('](/'), '会话引用不带磁盘路径目标');
  // id→源文件取回路径必须明示(2026-12-09 用户裁定「别只知道 id,不知道怎么获取源文件」;
  // 三轮补「可能设置了自定义文件地址」:取回指引引用稳定段的容器事实行,不写死 ~/.sunshinex)
  assert.ok(ENTITY_REF_LINE.includes('glob the entity data containers'), 'id→源文件 glob 取回指引在场(引用容器事实行)');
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
