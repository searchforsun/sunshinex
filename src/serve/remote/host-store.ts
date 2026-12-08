/**
 * 远程主机档案存储(spec 2026-11-24 远程工作区 SSH §4):host 档案(id/name/host/port/auth/
 * keyPath/keyPassphrase/password/enabled + hostKeyFingerprint)持久化单点——load 带 ENOENT
 * 容忍 + 坏档 quarantine + persist tmp+rename 原子写,骨架与 channels/store.ts 同款(先读它
 * 对齐习惯),仅数据形状换为 {version:1, hosts: RemoteHost[]}。
 * 落位:缺省 userConfigDir()/remote-hosts.json;构造注入档路径——测试传临时路径,绝不写真实
 * ~/.sunshinex。hostKeyFingerprint 字段为连接池 TOFU 首连记录面(§4:首连记录指纹进档案,
 * 指纹变化拒连),由 connection-pool 经 update 写入,store 不做指纹语义。
 * referencingWorkspaces(id,scanRoot?):扫 projectsRoot 下各 workspace.json 的 root 含
 * `ssh://<id>/` 前缀的工作区 slug,供 DELETE 主机 409 判定(Task 9);扫描根注入式——
 * 测试传临时根,缺省才落 projectsRoot(config/data-dir 单点)。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { writeJsonAtomic } from '../../catalog/io';
import { newId } from '../../ids';
import { projectsRoot } from '../../config/data-dir';
import { userConfigDir } from '../../config/env';

/** 主机档案(spec §4 档案形状;hostKeyFingerprint 为 TOFU 扩展字段,见头注)。 */
export interface RemoteHost {
  id: string;
  /** 显示别名(改别名不断链——连接按 id 寻档) */
  name: string;
  /** 连接目标:`user@hostname` 形态或 ~/.ssh/config 别名 */
  host: string;
  port?: number;
  /** 主凭据形态三种;keyboard-interactive 为 password 形态下的自动回退(pool 内处理,不单独建档) */
  auth: 'agent' | 'key' | 'password';
  keyPath?: string;
  keyPassphrase?: string;
  password?: string;
  enabled: boolean;
  /** 首连 TOFU 记录的 host key 指纹(`sha256:<hex>`);缺省=尚未首连,首连后由 pool 写入 */
  hostKeyFingerprint?: string;
  /** 远端系统描述(test 面 `uname -sr` 探测回填;缺省=未探测/探测失败——展示面缺省不显) */
  os?: string;
}

export interface HostStoreFile {
  version: 1;
  hosts: RemoteHost[];
}

/** 缺省档路径:~/.sunshinex/remote-hosts.json(与 schedules/channels-bindings 同层)。 */
export function remoteHostsFile(): string {
  return path.join(userConfigDir(), 'remote-hosts.json');
}

/** 新档案 id(2026-12-08 用户裁定「前缀_UUIDv4」):host_<uuid>——旧「36stamp+16hex」裸方言退役
 *  (可排序品味退役:列表排序走存储序,id 只做标识)。纯生成函数,无全局状态。 */
function newHostId(): string {
  return newId('host');
}

/** 条目形状宽容过滤口径(channels store 同款):id/name/host 非空 string + auth 三值枚举 +
 *  enabled boolean 才收,其余字段可选。 */
function isValidHost(h: unknown): h is RemoteHost {
  if (h === null || typeof h !== 'object' || Array.isArray(h)) return false;
  const o = h as Partial<RemoteHost>;
  return typeof o.id === 'string' && o.id !== ''
    && typeof o.name === 'string' && o.name !== ''
    && typeof o.host === 'string' && o.host !== ''
    && (o.auth === 'agent' || o.auth === 'key' || o.auth === 'password')
    && typeof o.enabled === 'boolean';
}

export class HostStore {
  private data: HostStoreFile;

  constructor(private readonly file: string = remoteHostsFile()) {
    this.data = this.load();
  }

  /** 坏档改名落点:`remote-hosts.json` → `remote-hosts.corrupt-<ts>.json`(同目录,尽力而为) */
  private corruptFile(): string {
    const base = path.basename(this.file);
    const stem = base.endsWith('.json') ? base.slice(0, -'.json'.length) : base;
    return path.join(path.dirname(this.file), `${stem}.corrupt-${Date.now()}.json`);
  }

  private load(): HostStoreFile {
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (e) {
      /* 缺失是常态(首启空库);其余读失败(权限/类型等)按坏档隔离,绝不阻塞启动 */
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, hosts: [] };
      console.warn('[remote-hosts] unreadable store, starting empty:', e instanceof Error ? e.message : String(e));
      this.quarantine();
      return { version: 1, hosts: [] };
    }
    try {
      const raw = JSON.parse(text) as unknown;
      if (raw === null || typeof raw !== 'object' || (raw as HostStoreFile).version !== 1 || !Array.isArray((raw as HostStoreFile).hosts)) {
        throw new Error('unsupported remote hosts file');
      }
      /* 宽容过滤:形状不合的条目逐条滤除,其余照收(spec §4 坏档 quarantine 同款口径) */
      const hosts = (raw as HostStoreFile).hosts.filter(isValidHost);
      return { version: 1, hosts };
    } catch (e) {
      console.warn('[remote-hosts] corrupt store, starting empty:', e instanceof Error ? e.message : String(e));
      this.quarantine();
      return { version: 1, hosts: [] };
    }
  }

  /** 坏档隔离:尽力改名到 `remote-hosts.corrupt-<ts>.json`;失败也按空库启动 */
  private quarantine(): void {
    try {
      fs.renameSync(this.file, this.corruptFile());
    } catch {
      /* 改名失败也按空库启动 */
    }
  }

  list(): RemoteHost[] {
    return this.data.hosts;
  }

  get(id: string): RemoteHost | undefined {
    return this.data.hosts.find((h) => h.id === id);
  }

  /** 新增档案:id 由 store 生成(调用方不传 id),返回带 id 的完整档案。 */
  add(host: Omit<RemoteHost, 'id'>): RemoteHost {
    const full: RemoteHost = { ...host, id: newHostId() };
    this.data.hosts.push(full);
    this.persist();
    return full;
  }

  /** 部分更新:只覆写 patch 点名字段(partial patch);缺席 id 回 undefined 不落盘。 */
  update(id: string, patch: Partial<Omit<RemoteHost, 'id'>>): RemoteHost | undefined {
    const i = this.data.hosts.findIndex((h) => h.id === id);
    if (i < 0) return undefined;
    this.data.hosts[i] = { ...this.data.hosts[i]!, ...patch };
    this.persist();
    return this.data.hosts[i];
  }

  remove(id: string): boolean {
    const i = this.data.hosts.findIndex((h) => h.id === id);
    if (i < 0) return false;
    this.data.hosts.splice(i, 1);
    this.persist();
    return true;
  }

  /** 引用扫描(DELETE 主机 409 判定面,Task 9 消费):扫 scanRoot(缺省 projectsRoot)下各
   *  `<slug>/data/workspace.json`,root 含 `ssh://<id>/` 前缀即引用(前缀含尾斜杠——`h1` 与
   *  `h12` 不互相误配)。坏档/无档/不可读逐目录容忍跳过,绝不抛。返回引用 slug 列表。 */
  referencingWorkspaces(id: string, scanRoot: string = projectsRoot()): string[] {
    const prefix = `ssh://${id}/`;
    const hits: string[] = [];
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(scanRoot, { withFileTypes: true });
    } catch {
      return hits; // 扫描根不存在/不可读:合法空态
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(scanRoot, ent.name, 'data', 'workspace.json'), 'utf8')) as { root?: unknown };
        if (typeof raw?.root === 'string' && raw.root.startsWith(prefix)) hits.push(ent.name);
      } catch {
        // 历史工作区无档/坏档 → 非引用,跳过
      }
    }
    return hits;
  }

  private persist(): void {
    try {
      // 凭据档落盘 0600(I-3 审查裁定:内联 password/keyPassphrase 属敏感凭据,serve-token
      // 先例同款;Windows ACL 由用户 profile 目录继承,POSIX 位才具真语义)
      writeJsonAtomic(this.file, JSON.stringify(this.data), 0o600);
    } catch (e) {
      console.error('[remote-hosts] persist failed:', e instanceof Error ? e.message : String(e));
    }
  }
}
