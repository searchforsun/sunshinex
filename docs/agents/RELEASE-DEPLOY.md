# 发布 · 部署 · 测试分层（RELEASE-DEPLOY）

> 2026-12-16 自 AGENTS.md §2 外迁（搬家零删减）；常用命令仍在 AGENTS.md §2。
> 规则与裁定的权威面在 AGENTS.md；本文只承载操作细节与参数。

## 测试分层

| 层 | 命令 | 要点 |
|----|------|------|
| 主仓单测 | `pnpm test` | 清空编译 dist/ → `node --test` 全量；测试数据钉仓内 `.data-test`；pty.test 串行收尾（win32 conpty 与并发 daemon pty 即挂死，上游问题）+ `--test-force-exit` 兜 fs.watch 句柄迟滞。经 `scripts/gate-run.cjs` 门链互斥锁整程持锁（`.gate-lock`）：并发门链后到方 fast-fail 上屏持锁者后退出，死进程/超龄 4h 残锁自动接管——多会话并发互删共享产物（T20）由锁根除 |
| GUI 全量 | `pnpm --dir gui run test` | pretest 先 typecheck；vitest 单测 + e2e（起真 daemon）经 gate-run `gui-test` 链整程持锁（含主仓 clean-dist+tsc 编译段——e2e 运行期 spawn 主仓 dist 产物） |
| GUI e2e 单跑 | `pnpm --dir gui run test:e2e` | pretest 先构建 dist-gui；主仓 dist 须先在 |
| 桌面壳 | `pnpm --filter sunshinex-shell run test`；冒烟 `pnpm shell:smoke` | 冒烟 = electron 真启动→加载→有序退，退出码判过 |
| 真实模型 e2e | `node scripts/e2e-real.mjs` | 手动门（花真金 token）：真适配器/流式/工具链/安全链全链唯此能验；需 providers 条目 apiKey 已配密钥 |
| 长任务基准集 | `node scripts/eval-run.mjs [--only <id>] [--variant <目录>:<标签>]… [--replicate <n>] [--dry-run]` | 手动门：6 固定任务量化完成率与干预次数，脚本验盘为权威判定；多臂消融协议见 `docs/REVIEW-PROTOCOL.md`；`SUNSHINEX_EVAL_CLI` env=测试缝（bench.test 假 CLI 驱动臂循环真执行路径，零真金——生产面不设走 dist 入口） |

## 联调（serve / GUI dev）

联调：`pnpm --dir gui run typecheck`；`pnpm --dir gui run dev`（`VITE_SERVE_URL` 指向后端）；`pnpm cli serve` → `http://127.0.0.1:7788/`（host 恒回环；`--port` 覆盖，`--port=0` 临时端口——listen(0) 由内核派位，回执报实际监听端口；缺省免鉴权，`--token` 启用）。HTTP posture（D58 裁定）：单用户本机工具，安全第一道=回环绑定；缺省免鉴权档不验 Host/Origin/Content-Type，跨站 simple POST 的理论可达面显式接受；多用户/不可信环境用 `--token`。daemon 服务 dist-gui 静态产物——改完 GUI 源码须 `pnpm gui:build` 再刷新（dev 热更免重建）。

## 桌面端部署与重装

```bash
node scripts/deploy-gui.mjs verify|deploy|reinstall [--dir ...|--no-build|--pristine]
NODE_OPTIONS=--use-system-ca pnpm shell:dist   # 壳全链：版本同步→主仓 build→gui build→壳 esbuild→NSIS 包
./shell/release/sunshinex-<version>-win-x64-setup.exe /S   # 静默重装（沿用上次安装目录，装毕自启）
# Git Bash 坑：裸 /S 会被 MSYS 路径转换吞掉→弹交互向导；前缀 `MSYS_NO_PATHCONV=1` 或改 cmd /c 执行
```

- 打包输出恒 `shell/release` 一个目录（用户裁定）：不同版本=文件名并存（deploy-gui 按 mtime 取本机架构最新），同版本=同名覆盖；禁止每轮换输出目录。
- 纯 `gui/` 改动 deploy 即可（dist-gui 推装+重启，留 dist-gui.old 回滚点）；改 `shell/` 源码必须 reinstall（改动落 app.asar，推装覆盖不到），装后装配校验自动化；`--pristine` 连用户态历史一并清（会话数据 `~/.sunshinex/projects/` 不动）。
- 壳链铁律：`NODE_OPTIONS=--use-system-ca` 必带；整链必须走根 `shell:dist`（壳包自身 dist 无 esbuild，出旧束）；退出码勿经管道取；装新先杀旧；asar 无压缩可 `grep -a` 直查新束标志。

## 发版

总入口 `node scripts/release.mjs --bump patch`（`--dry-run`/`--no-gui`/`--clobber`）：先过全量门禁（主仓全量→selfcheck→GUI 全量→壳单测→shell:smoke），再出 TUI tgz 与 GUI 安装包两线；参数细节见 `node scripts/release.mjs --help`（脚本内置用法说明），CI 见 §13 与 docs/agents/PLATFORM.md；npm publish 经 `prepublishOnly` 强制 test+selfcheck。
