import { describe, it, expect } from 'vitest';
import { isRemoteRoot, parseRemoteRoot, remoteRootOf } from './root-scheme';

/**
 * GUI 镜像 root-scheme 单测(remote-workspace-ssh Task 12):断言与后端 src/config/root-scheme.test.ts
 * 同形——谓词/解析/拼装 roundtrip 三面逐一镜像,防两侧形态漂移(单一形态语义,两份镜像同锚钉死)。
 */
describe('root-scheme(gui 镜像)', () => {
  it('ssh:// 谓词与解析(后端同形断言)', () => {
    expect(isRemoteRoot('D:\\proj')).toBe(false);
    expect(isRemoteRoot('ssh://01HX/proj')).toBe(true);
    const p = parseRemoteRoot('ssh://01HX/home/u/my%20proj');
    expect(p).toEqual({ hostId: '01HX', path: '/home/u/my proj' });
  });

  it('拼装 roundtrip(路径含斜杠/空格/Unicode)(后端同形断言)', () => {
    const r = remoteRootOf('01HX', '/home/u/我的 项目');
    expect(parseRemoteRoot(r).path).toBe('/home/u/我的 项目');
  });

  it('形态不合法(无 hostId/无路径分隔)解析抛错(后端 deferred minor ④ 同面补锚)', () => {
    expect(() => parseRemoteRoot('ssh://')).toThrow();
    expect(() => parseRemoteRoot('ssh://onlyhost')).toThrow();
    expect(() => parseRemoteRoot('ssh:///noid')).toThrow();
  });
});
