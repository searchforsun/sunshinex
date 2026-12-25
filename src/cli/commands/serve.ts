import * as fs from 'node:fs';
import * as path from 'node:path';
import { GuiDaemon, LOOPBACK_HOST, assembleGuiModel } from '../../serve/daemon';
import { buildModel } from '../../runtime';
import { resolveDataDir } from '../../config/data-dir';
import { ensureCliShim, prependShimPath } from '../../config/cli-shim';
import type { CliArgs } from '../../entry-shared';
import { resolveCommandDir } from '../dir-arg';
import { t } from '../../i18n';

/** 缺省端口（spec §4.3 鉴权/监听裁定的用户面常量）：--port=N 可覆盖；--port=0 临时端口（listen(0)，回执报实际监听端口——daemon handle s.port 恒回真实绑定值） */
const SERVE_DEFAULT_PORT = 7788;

/**
 * GUI daemon 薄壳入口（spec §3/§4.3；G3 会话中心修正）：目录判据同 run/pipeline 统一单点
 * （--workdir 优先、裸词报错），**降级为「启动即预选工作区」**（无头/开发场景保旧形态；缺省无预选——
 * daemon 空注册表启动，GUI 从首页 POST /session/new 新建）；模型装配与 CLI run 同源 buildModel
 * （--model/--effort 等旋钮沿用，daemon 级单例供各会话共享）。启动后打印端口与 token；给了预选目录时
 * token 落 `<dataDir>/serve-token`（§4.3：GUI 首启读取的带外通道——工作区级，无预选仅终端打印）；
 * SIGINT/SIGTERM → await close() → exit 0。
 * G4：`--manual` 与 --root 组合时预选会话以 manual 权限模式装配（审批/问询挂起面，计划裁定 2）。
 * G5：`--mode=manual` 与 `--manual` 同义（解析后等价，CLI mode 白名单单点校验在前）。
 */
export async function runServe(args: CliArgs): Promise<void> {
  // 浏览器插件形态按运行环境定(用户不可选):网页端=系统默认浏览器(桌面壳另由 Electron 判定为内置侧栏)
  process.env.SUNSHINEX_HOST = 'serve';
  // 目录来源统一单点（规格 §6.2）：与 run/pipeline 同判据——--workdir 优先，位置参数目录报 unrecognized 不启动。
  // 会话中心降级（spec §3）：预选缺省无——空注册表启动，会话经 GUI 首页/HTTP 创建
  const d = resolveCommandDir(args);
  if (d === undefined) return;
  const preselect = d.dir !== undefined ? path.resolve(d.dir) : undefined;

  // --port 校验：只认纯数字串且 0-65535（0=临时端口，listen(0) 由内核派位、回执报实际值）——parseInt
  //  宽松形态（'12abc'、'0x10'）与裸 --port/数组形态一律 fail-fast（stderr + exit 1，同「无法识别命令」
  //  收口形态）；缺省回落 SERVE_DEFAULT_PORT
  const portRaw = args.flags.port;
  // --token <t>(G10):显式传入才启用鉴权;缺省免鉴权档(服务恒绑 127.0.0.1,本地工具不设密)
  const tokenFlag = typeof args.flags.token === 'string' && args.flags.token.length > 0 ? args.flags.token : undefined;
  let port = SERVE_DEFAULT_PORT;
  if (portRaw !== undefined && portRaw !== '') {
    if (typeof portRaw !== 'string' || !/^\d+$/.test(portRaw)) {
      console.error(t(`Invalid --port value: ${String(portRaw)} (digits only, 0-65535, 0 = ephemeral)`, `非法的 --port 取值：${String(portRaw)}（纯数字，0-65535，0=临时端口）`));
      process.exitCode = 1;
      return;
    }
    const n = Number(portRaw);
    if (n < 0 || n > 65535) {
      console.error(t(`Invalid --port value: ${String(portRaw)} (digits only, 0-65535, 0 = ephemeral)`, `非法的 --port 取值：${String(portRaw)}（纯数字，0-65535，0=临时端口）`));
      process.exitCode = 1;
      return;
    }
    port = n;
  }

  // 静态根解析链（2026-10-08 安装用户实测定案）：①cwd/dist-gui（开发仓形态，显式覆盖位）——
  // 缺场回落 ②npm 包内 gui-dist/（安装形态：sunshinex serve 在任意目录开箱即得浏览器 GUI；
  // 由发版链构建拷入 package root，见 scripts/release.mjs pack 前置）。两级皆缺才 API-only（404 hint）。
  // 启动探测一次 index.html，在场挂静态（GET 兜底 index.html/SPA）。
  const cwdGui = path.resolve('dist-gui');
  const pkgGui = path.resolve(__dirname, '..', '..', '..', 'gui-dist'); // dist/cli/commands/ 三级上溯 → 包根
  const staticRoot = fs.existsSync(path.join(cwdGui, 'index.html'))
    ? cwdGui
    : fs.existsSync(path.join(pkgGui, 'index.html'))
      ? pkgGui
      : cwdGui; // 两级皆缺：保留旧口径（探测失败 → API-only hint）
  // 多源多模型装配（G13 反馈轮对齐 TUI entry 形态；2026-10-23 收口为 serve/daemon 单点工厂）：
  // providers 键展开为 /model 选择卡数据面;桌面壳同源调用（同束 ModelSwitcher,instanceof 注入闸恒真）。
  // providers 根取预选目录（缺省 cwd,同 TUI launchRoot 口径）;2026-10-28 spec §15:providers 列表
  // 唯一事实源,choices 非空恒切首个源模型（default 选项不再露出）。
  const providerRoot = preselect ?? process.cwd();
  const assembled = assembleGuiModel(buildModel(args.flags), providerRoot, args.flags);
  for (const w of assembled.warnings) console.error(t(`settings warning: ${w}`, `settings 警告：${w}`));
  const daemon = new GuiDaemon({ model: assembled.model, staticRoot, providerRoot });
  const s = await daemon.start({ port, ...(tokenFlag !== undefined ? { token: tokenFlag } : {}), discovery: { source: 'serve' } });

  // 会话内 CLI 启动器（~/.sunshinex/bin）：daemon 就绪后写入 sh/cmd 并注入本进程 PATH（会话/子进程继承）。
  // 失败不阻塞 serve——启动器是可用性增强，非服务前置条件；SUNSHINEX_CLI_SHIM=off 可整体关闭。
  if (process.env.SUNSHINEX_CLI_SHIM !== 'off') {
    try {
      ensureCliShim({ execPath: process.execPath, cliScript: path.resolve(process.argv[1] ?? __filename), electron: Boolean(process.versions.electron) });
      prependShimPath(process.env);
    } catch { /* best effort */ }
  }

  // token 带外通道（§4.3）：写 <dataDir>/serve-token（dataDir 首启可能不存在，recursive 建）——工作区级
  // 落档只在给了预选目录时（无预选无工作区可挂，仅终端打印；GUI 首页建会话后 T2 workspace.json 补发现面）。
  // G2 JSON 化：{token, port, pid} 三件——GUI/工具可发现性（port=实际监听值、pid=宿主进程；另一实例
  // 起时同端口 EADDRINUSE 天然互斥，不会出现双 daemon 双 token 各自为政的分裂态）；
  // mode 0600：timing-safe 比较裁定依赖「token 对本地读者非秘密」，文件权限是唯一真实边界——多用户机器防护
  // （终审提升裁定）
  if (preselect !== undefined) {
    const dataDir = resolveDataDir(preselect);
    fs.mkdirSync(dataDir, { recursive: true });
    if (s.token !== undefined) {
      fs.writeFileSync(path.join(dataDir, 'serve-token'), JSON.stringify({ token: s.token, port: s.port, pid: process.pid }, null, 2), { mode: 0o600, encoding: 'utf8' });
    }
  }

  console.log(`sunshinex serve listening at http://${LOOPBACK_HOST}:${s.port}`);
  // 浏览器入口提示（T5δ）：静态探测在场（index.html 已构建）时 token 行合并为「浏览器打开+token」
  // 单行入口提示；静态不在场（API-only）保留纯 token 行——无 GUI 可开，指向浏览器只会误导
  const staticMounted = fs.existsSync(path.join(staticRoot, 'index.html'));
  if (staticMounted) {
    console.log(
      s.token !== undefined
        ? t(`open http://${LOOPBACK_HOST}:${s.port} in a browser (token: ${s.token})`, `在浏览器打开 http://${LOOPBACK_HOST}:${s.port}（token: ${s.token}）`)
        : t(`open http://${LOOPBACK_HOST}:${s.port} in a browser (local access, no token)`, `在浏览器打开 http://${LOOPBACK_HOST}:${s.port}（本地访问,免 token）`),
    );
  } else if (s.token !== undefined) {
    console.log(`token: ${s.token}`);
  }
  console.log(
    t(
      `static root: ${staticRoot}${staticMounted ? '' : ' (GUI assets not built — run pnpm --filter gui build)'}`,
      `静态根：${staticRoot}${staticMounted ? '' : '（GUI 产物未构建——运行 pnpm --filter gui build）'}`,
    ),
  );

  // --root 预选降级（spec §3 裁定）：给了目录即 createSession 并激活（无头/开发场景保旧形态），打印
  // active session 行；缺省无预选——空注册表启动，会话经 GUI 首页 / POST /session/new 创建。
  // 预选目录非法（不存在/非目录）fail-fast：用户显式给的路径必须成立，静默空跑更糟
  if (preselect !== undefined) {
    // --manual（G4）：预选会话走 acceptEdits 权限模式（审批/问询经 WS 挂起帧 + HTTP 回执闭环；manual→acceptEdits 正名,spec §3.2）；
    // 缺省 full-access 零行为变化。计划裁定 2：flag 只作用于预选会话——GUI 首页新建会话的 mode 面归后续任务。
    // G5：--mode=acceptEdits 与 --manual 同义（解析后等价——mode 白名单 read-only|acceptEdits|full-access 已由 CLI
    // 单点校验，此处只认 acceptEdits；其余值对 serve 预选会话无 acceptEdits 语义，维持 full-access 缺省）
    const acceptEdits = args.flags.manual === true || args.flags.mode === 'acceptEdits';
    const r = daemon.createSession(preselect, acceptEdits ? { mode: 'acceptEdits' } : undefined);
    if (!r.ok) {
      console.error(t(`Invalid root: ${preselect} (${r.error.message})`, `非法的根目录：${preselect}（${r.error.message}）`));
      await daemon.close();
      process.exitCode = 1;
      return;
    }
    console.log(t(`active session: ${r.value.sessionId} (root: ${preselect})`, `激活会话：${r.value.sessionId}（根目录：${preselect}）`));
  } else {
    console.log(t('no preselected root — create sessions via the GUI home or POST /session/new', '未预选根目录——会话经 GUI 首页或 POST /session/new 创建'));
  }

  // 信号收口：单次化（closing 防双信号重入），await 完整 teardown 序再退（exit 0——用户主动停机非故障）。
  // 2026-10-08 用户实测加固：①入口即打一行反馈（Ctrl+C 后终端无回显，用户以为卡死——实为收口在跑
  // 或 cmd.exe 垫片的 Terminate batch job (Y/N)? 提示在等输入）；②close 加 5s 有界兜底（teardown 任一步
  // 悬挂也保证可退——理论上各步本就有界，此为保险层）；③Windows 增 Ctrl+Break（SIGBREAK）与 SIGHUP 面。
  let closing = false;
  const shutdown = (): void => {
    if (closing) return;
    closing = true;
    console.error('[serve] 收到中断信号，正在收口（最多 5s）…');
    const force = setTimeout(() => process.exit(0), 5_000);
    force.unref?.();
    void daemon.close().then(
      () => process.exit(0),
      (err) => {
        console.error('[serve] close failed:', err);
        process.exit(1);
      },
    );
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGBREAK', shutdown);
  process.on('SIGHUP', shutdown);
  // 事件循环由 listen socket 持有，无需额外保活定时器
}
