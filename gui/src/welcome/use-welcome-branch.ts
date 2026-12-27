import { useEffect, useRef, useState } from 'react';
import { msg } from '../i18n';
import { withMinSpin } from '../ui-util';
import type { WelcomeComposerConn } from './welcome-conn';

/** 欢迎页分支选择簇(「选择不切换」):git 目录拉分支清单+占用清单;
 *  菜单点选/新建只改**选中态**(发送时统一落地——非隔离=确认后主工作区切换,隔离=worktree 签出),
 *  新建分支=仅 `git branch` 不切换;被其他 worktree 签出的分支禁用+「已签出」标记。
 *  实际切换/签出的冲突校验在发送时 daemon 实测兜底(菜单清单可能过期)。 */
export function useWelcomeBranch(conn: WelcomeComposerConn, picked: string, isDefaultPicked: boolean, setHint: (msg: string) => void) {
  const [gitBr, setGitBr] = useState<{ current: string; branches: string[]; occupied?: Record<string, string> } | null>(null);
  const [branchOpen, setBranchOpen] = useState(false);
  const [selectedBranch, setSelectedBranch] = useState('');
  const [creating, setCreating] = useState(false);
  const branchRef = useRef<HTMLDivElement | null>(null);
  /** 应答代际号(「默认工作区没有 git 却有分支残留」):切项目瞬间旧项目的
   *  gitBranches 应答可能晚到,把刚清空的 gitBr 又写回来——非 git 的默认工作区于是残留上个项目
   *  的分支/隔离 pill。每次请求/清空递增代际,应答回来代际不符即丢弃 */
  const reqRef = useRef(0);
  const refresh = (root: string): void => {
    const id = ++reqRef.current;
    void conn.gitBranches(root).then(
      (r) => {
        if (reqRef.current !== id) return;
        setGitBr(r.branches.length > 0 ? r : null);
      },
      () => {
        if (reqRef.current === id) setGitBr(null);
      },
    );
  };
  useEffect(() => {
    if (picked === '' || isDefaultPicked) {
      reqRef.current += 1; // 作废在途应答(旧项目的分支清单不得回写)
      setGitBr(null);
      setSelectedBranch('');
      setBranchOpen(false);
      return;
    }
    refresh(picked);
    return () => undefined;
  }, [picked, conn, isDefaultPicked]);
  useEffect(() => {
    if (!branchOpen) return;
    const onDown = (e: MouseEvent): void => {
      if (branchRef.current !== null && e.target instanceof Node && !branchRef.current.contains(e.target)) setBranchOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [branchOpen]);
  /** 菜单点选=只改选中态(占用项由菜单禁用,不会到达) */
  const pick = (b: string): void => {
    setSelectedBranch(b === gitBr?.current ? '' : b);
    setBranchOpen(false);
  };
  /** 新建分支(仅创建不切换):git branch + 回源清单 + 选中新建项;已存在/非法名 hint 可见化 */
  const createBranchOnly = (b: string): void => {
    if (picked === '' || creating) return;
    setCreating(true);
    withMinSpin(conn.gitBranchCreate(picked, b))
      .then(() => {
        setSelectedBranch(b);
        refresh(picked);
        setBranchOpen(false);
      })
      .catch((err: unknown) => setHint(`${msg('welcome.branch.createFailed')}: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => setCreating(false));
  };
  /** 拉取远程分支到本地(「分支弹窗支持 fetch 按钮」):daemon fetch --all --prune
   *  + 仅远程分支建本地跟踪分支,清单回源;返回新建数(弹层提示「拉取 N 个」),失败抛错由弹层提示行回显 */
  const fetchRemote = async (): Promise<{ fetched: string[]; warning?: string }> => {
    if (picked === '' || isDefaultPicked) return { fetched: [] };
    const r = await conn.gitFetchRemote(picked);
    refresh(picked);
    return r;
  };
  return { gitBr, branchOpen, setBranchOpen, branchRef, selectedBranch, setSelectedBranch, pick, createBranchOnly, fetchRemote, refresh, creating };
}
