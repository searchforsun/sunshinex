/**
 * remote-route 路由面单元锚(Task 9 修复环 I-1):remoteWithin 判界边界——base='/'(远端根工作区,
 * `ssh://host/` 可注册形态)恒 within:根即远端文件系统全域,remoteJoin 的 .. 段折叠已在根钳制,
 * 无域外形态。修复前 base='/' 时 startsWith('//') 恒假,session-changes 的 changeContent/
 * safeRels/restoreChange 对一切路径误判 CHANGES_PATH 400。非根 base 域内放行/域外拒/尾斜杠
 * 归一/前缀撞名不误放行为既有语义回归锚;remoteJoin 附带根钳制锚(域外坍缩为根下)。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { remoteWithin, remoteJoin } from './remote-route';

describe('remote-route 判界/拼装边界(修复环 I-1)', () => {
  test('base=/ 恒 within(远端根工作区无域外形态,I-1 修复锚)', () => {
    assert.equal(remoteWithin('/', '/'), true, '根自身');
    assert.equal(remoteWithin('/', '/a.txt'), true, '根下一级文件');
    assert.equal(remoteWithin('/', '/home/u/proj/a.txt'), true, '根下深层路径');
  });

  test('非根 base:域内放行/域外拒/尾斜杠归一/前缀撞名不误放行', () => {
    assert.equal(remoteWithin('/home/u/proj', '/home/u/proj'), true, '恰为根');
    assert.equal(remoteWithin('/home/u/proj', '/home/u/proj/a.txt'), true, '根下文件');
    assert.equal(remoteWithin('/home/u/proj', '/home/u/proj/sub/b.ts'), true, '根下深层');
    assert.equal(remoteWithin('/home/u/proj', '/home/u/evil.txt'), false, '域外兄弟路径拒');
    assert.equal(remoteWithin('/home/u/proj', '/home/u/projx'), false, '前缀撞名不误放行');
    assert.equal(remoteWithin('/home/u/proj/', '/home/u/proj/a.txt'), true, '尾斜杠 base 归一');
  });

  test('remoteJoin:.. 段折叠,根处钳制不越出(远端根形态的域外坍缩面)', () => {
    assert.equal(remoteJoin('/', 'a.txt'), '/a.txt', '根拼一级');
    assert.equal(remoteJoin('/home/u/proj', '../evil.txt'), '/home/u/evil.txt', '非根 .. 折叠出界(由 remoteWithin 拒)');
    assert.equal(remoteJoin('/', '../evil.txt'), '/evil.txt', '根处 .. 钳制,坍缩为根下');
  });
});
