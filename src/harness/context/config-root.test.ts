import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ContextManager } from './index';
import { FileStore } from '../../storage/adapter';

/**
 * configRoot 接缝（远程配置面,spec 2026-12-15-remote-config-plane §2.1）：ContextManager 配置族
 * 读取根（AGENTS.md/技能/团队/子智能体/提示词槽位）可注入镜像目录——缺席=root（本地行为零变化
 * golden 锚）；ssh 会话 daemon 预拉镜像后 configRoot=镜像目录,装配读面命中镜像。
 * 测试卫生同 assemble.test：数据目录/全局技能根/HOME 钉文件私有目录。
 */
process.env.SUNSHINEX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-croot-data-'));
process.env.SUNSHINEX_USER_SKILLS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-croot-uskills-'));
process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-croot-home-'));

test('configRoot:配置族读镜像目录(AGENTS.md/技能/团队/子智能体),工作区 root 不受影响', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-croot-ws-'));
  const mirror = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-croot-mirror-'));
  try {
    // 镜像=配置族投影;工作区本体(root)留空(对照组:无 configRoot 时装配读不到任何配置)
    fs.writeFileSync(path.join(mirror, 'AGENTS.md'), '# 项目规范:镜像版\n');
    fs.mkdirSync(path.join(mirror, '.sunshinex', 'skills', 'mirrored'), { recursive: true });
    fs.writeFileSync(path.join(mirror, '.sunshinex', 'skills', 'mirrored', 'SKILL.md'), '---\nname: mirrored\ndescription: 镜像技能\nversion: 1.0.0\n---\n正文\n');
    const cm = new ContextManager(root, new FileStore(root), undefined, { configRoot: mirror });
    const items = cm.assemble([]);
    assert.ok(items[0].content.includes('镜像版'), 'AGENTS.md 读镜像(configRoot)');
    const skillsIdx = items.find((i) => i.content.includes('mirrored'));
    assert.ok(skillsIdx !== undefined, '技能索引读镜像(configRoot)');
    assert.equal(cm.root, root, 'get root 恒工作区本体(env 行/数据域面不变)');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(mirror, { recursive: true, force: true });
  }
});

test('configRoot 缺席=装配读 root(本地行为零变化 golden 锚)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunshinex-croot-local-'));
  try {
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '# 本地规范\n');
    const cm = new ContextManager(root, new FileStore(root));
    const items = cm.assemble([]);
    assert.ok(items[0].content.includes('本地规范'), '缺省 configRoot=root');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
