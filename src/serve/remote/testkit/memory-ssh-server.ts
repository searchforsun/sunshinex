/**
 * 内存 ssh2 server 测试夹具(spec §6「ssh2 库 server 模式起内存 SSH server…免真实 sshd」):
 * 用同包 ssh2 的 Server 类起回环监听的内存 SSH 服务,session exec 按 script 数组顺序回放
 * (stdout/stderr/exit 逐次消费)。夹具只测连接层(池/握手/认证),**SFTP 不实现**——SFTP 面
 * 的测试走 pool 的 sftpFactory 假件缝(同批裁定);PTY 亦不实现(serve pty 路由在 Task 9/10,
 * 需要时再扩)。
 * 裁定:
 * - **host key 固定**(模块级生成一次,进程内所有实例同 key):pool 的 TOFU 断言需要跨连接
 *   /跨实例指纹稳定;模块级常量即「固定 host key 便于断言」的最低成本实现。
 * - 认证:none 恒拒(真 sshd 语义,防凭据路径被缺省首试的 none 短路;I-4 审查裁定),其余
 *   password/publickey/agent/keyboard-interactive 一律 accept——夹具只服务连接层集成测试;
 *   「认证失败」分支经 rejectPassword+rejectKeyboardInteractive 双拒挂点结构性可达。
 * - script 为**全局 FIFO**:多 client 并发连接共享同一回放序列(并发测试断言两连接合计消费
 *   完全部步);步耗尽后再 exec 回 exit 1 + stderr 提示,让测试用例尽早暴露脚本步数不足。
 * - exec 绝不带 PTY(T2 审查接线约束:PTY 会把 LF→CRLF 混进协议行)——夹具裸 exec 回放,
 *   stdout/stderr 原样写,不做任何行尾加工。
 * - close() 关监听 + 对全部存活 SSH 连接发 disconnect 并收尾(ssh2 Server.close 只关底层
 *   net 监听,不踢既有连接);返回 port 回环(127.0.0.1),零外连。
 */
import * as ssh2 from 'ssh2';

/** 单步回放脚本:一次 exec 的三面(stdout/stderr/exit,均可缺省);hang=真时通道挂起不退出
 *  (供 pool 的 execKill/timeoutMs 杀通道路径测试,信号到达才终结)。 */
export interface MemoryExecStep {
  stdout?: string;
  stderr?: string;
  exit?: number;
  hang?: boolean;
}

/** 夹具选项:rejectPassword / rejectKeyboardInteractive=真时分别拒绝对应认证方法(测 pool 的
 *  keyboard-interactive 回退与「认证失败」归一化分支)。 */
export interface MemorySshServerOptions {
  rejectPassword?: boolean;
  rejectKeyboardInteractive?: boolean;
}

/** 夹具句柄:port 回环端口 + close 收尾;execs 记录被 exec 的命令行(断言用);clientCount
 *  查存活连接数(pool「单 Client 复用/闲置收线」断言用)。 */
export interface MemorySshServerHandle {
  port: number;
  close(): Promise<void>;
  /** 已消费的 exec 记录(命令行原样,顺序即消费序) */
  readonly execs: Array<{ command: string }>;
  /** 存活 SSH 连接数 */
  clientCount(): number;
}

/** 固定 host key(模块级生成一次,进程内恒同;ed25519,纯内存生成零盘 IO)。 */
const HOST_KEY = ssh2.utils.generateKeyPairSync('ed25519');

export async function startMemorySshServer(script: MemoryExecStep[], opts: MemorySshServerOptions = {}): Promise<MemorySshServerHandle> {
  const execs: Array<{ command: string }> = [];
  // script 取步游标(全局 FIFO;并发连接共享)
  let cursor = 0;
  const connections: ssh2.Connection[] = [];
  // 挂起中的通道(hang 步):signal 到达时逐个终结
  const hangs: Array<{ stream: ssh2.ServerChannel; exitCode: number }> = [];

  /** POSIX 信号 → 终结退出码(128+n 惯例)。SSH 线上信号名无 SIG 前缀(ssh2 客户端把
   *  SIGKILL 剥成 KILL 发送),查表前统一剥前缀。 */
  const SIGNAL_NO: Record<string, number> = { HUP: 1, INT: 2, QUIT: 3, KILL: 9, TERM: 15 };
  const signalCodeOf = (name: string): number => 128 + (SIGNAL_NO[name.toUpperCase().replace(/^SIG/, '')] ?? 0);

  const server = new ssh2.Server({ hostKeys: [HOST_KEY.private] }, (client) => {
    connections.push(client);
    client.on('close', () => {
      const i = connections.indexOf(client);
      if (i >= 0) connections.splice(i, 1);
    });
    // 认证:none 恒拒(真 sshd 语义——ssh2 客户端缺省先试 none,收了它凭据路径就永远走不到,
    // KI 回退/认证失败分支都会被 none 短路;2026-12-04 I-4 审查裁定)。其余全收为缺省;
    // rejectPassword+rejectKeyboardInteractive 同真 = 凭据全拒(publickey/agent 一并拒——
    // 本机可能挂真 ssh-agent,只拒 password/KI 会被 agent 的真公钥「救活」),逼出「认证失败」
    // 归一化分支;rejectPassword 单真 = 逼 client 走 keyboard-interactive 回退
    client.on('authentication', (ctx) => {
      if (ctx.method === 'none') return ctx.reject();
      if (opts.rejectPassword === true && opts.rejectKeyboardInteractive === true) return ctx.reject();
      if (opts.rejectPassword === true && ctx.method === 'password') return ctx.reject();
      if (opts.rejectKeyboardInteractive === true && ctx.method === 'keyboard-interactive') return ctx.reject();
      return ctx.accept();
    });
    // ssh2 server 面:连接 → session → exec(三层;exec 挂在 Session 上,不在 Connection)
    client.on('session', (accept) => {
      const session = accept();
      session.on('signal', (_accept, _reject, info) => {
        // signal 请求无回包语义(ssh2 客户端 wantReply=false,accept 未定义,不可调)
        for (const rec of hangs) {
          try {
            rec.exitCode = signalCodeOf(info.name);
            rec.stream.exit(rec.exitCode);
            rec.stream.end();
            rec.stream.close();
          } catch {
            /* 通道已关 */
          }
        }
        hangs.length = 0;
      });
      session.on('exec', (acceptExec, _rejectExec, info) => {
        const stream = acceptExec();
        execs.push({ command: info.command });
        const step = cursor < script.length ? script[cursor++] : undefined;
        if (step === undefined) {
          // 步耗尽:exit 1 + stderr 提示(让测试尽早暴露脚本步数不足,而非静默挂起)
          stream.stderr.write('[memory-ssh-server] script exhausted\n');
          stream.exit(1);
          stream.end();
          return;
        }
        if (step.hang === true) {
          // 挂起步:不写 exit/end,通道常开,等 signal(或 client 主动关)终结
          const rec = { stream, exitCode: 0 };
          hangs.push(rec);
          if (step.stdout !== undefined) stream.write(step.stdout);
          if (step.stderr !== undefined) stream.stderr.write(step.stderr);
          return;
        }
        if (step.stdout !== undefined) stream.write(step.stdout);
        if (step.stderr !== undefined) stream.stderr.write(step.stderr);
        stream.exit(step.exit ?? 0);
        stream.end();
      });
    });
  });

  const port = await new Promise<number>((ok, no) => {
    server.on('error', no);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr === null || typeof addr === 'string') return no(new Error('memory ssh server listen failed'));
      ok(addr.port);
    });
  });

  return {
    port,
    execs,
    clientCount: () => connections.length,
    close(): Promise<void> {
      return new Promise((ok) => {
        // 先踢既有 SSH 连接(end = SSH disconnect + socket 收尾),再关底层监听
        for (const c of connections.slice()) c.end();
        server.close(() => ok());
      });
    },
  };
}
