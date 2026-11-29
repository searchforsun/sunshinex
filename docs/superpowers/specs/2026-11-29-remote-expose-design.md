# 远程暴露（Remote Expose）设计：扫码即控的手机入口

日期：2026-11-29
状态：已评审（用户逐节确认）
关联：serve daemon（`src/serve/daemon.ts`）、gui（`gui/`）、`2026-10-06-gui-v1-design.md`

## 目标

用户在 gui 左侧菜单（设置图标左侧）点击手机图标，弹窗内一键开启远程控制：
serve 自动拉起 cloudflared 快速隧道，生成 `https://<随机>.trycloudflare.com/c?tk=<token>`
公网链接并以二维码呈现。手机（任何网络）扫码即进入现有 gui 界面操控 sunshinex。
全程零域名、零注册、零路由器配置、控制端零安装。

非目标（本期不做）：
- `--host 0.0.0.0` 直暴公网（避免无 HTTPS 裸奔路径）
- frp/自建固定隧道（接口留扩展点，不实现）
- 多 token 管理、已连接设备数追踪
- gui 深度移动端重构（仅微调，见 §7）

## 决策记录

| 决策点 | 选择 | 理由 |
|---|---|---|
| 隧道层归属 | daemon 内置 ExposeManager（方案 A） | GUI 弹窗可直接开/关/刷新，daemon 重启自动恢复隧道 |
| 公网入口 | cloudflared quick tunnel，二进制运行期自动下载 | 零配置；二进制不进 npm/git，钉版本+sha256 |
| token 模型 | 单个长期 token（30 天），手动刷新即吊销重发 | 单用户场景；URL 每次重启变化本身是层防护 |
| 手机端形态 | 现有 gui 微调（用户确认已具响应式基础） | 不另起轻量页 |

## 1. 组件与文件结构

### serve 侧

**`src/serve/expose.ts`（新）**——expose 权威单点，`ExposeManager`：
- `enable()` / `disable()` / `status()`
  - cloudflared 子进程生命周期：spawn
    `cloudflared tunnel --url http://127.0.0.1:<port>`，从 stdout 解析
    `https://xxxx.trycloudflare.com`；崩溃自动重启（指数退避，复用
    `daemon.ts:759` builtin browser facade 的启动重试模式）；disable 时 kill。
  - 二进制下载：固定官方源 + 钉版本，下载后 sha256 校验（hash 随版本写死）；
    存 daemon 数据目录。下载进度经状态帧上报弹窗。
- token 管理：`crypto.randomBytes(32)` base64url 生成；持久化到数据目录
  `expose-state.json`（0600，重启不丢）；校验一律 `crypto.timingSafeEqual`；
  `refreshToken()` 使旧 token/cookie 立即失效。
- 状态持久化：`{ enabled, token, url? }`；daemon 重启时 `enabled=true` 则自动
  重新拉起隧道（URL 会变，token 不变）。

**`src/serve/daemon.ts`（改）**：
- 挂 4 个 REST 端点（路由表 `auth: true` 标记，本机直连沿用现有 Bearer 机制）：
  `GET /expose/status`、`POST /expose/enable`、`POST /expose/disable`、
  `POST /expose/token/refresh`
- 新增 `POST /auth/exchange`（见 §2）
- HTTP 鉴权层（约 `daemon.ts:1372`）：识别隧道来源请求（cloudflared 转发请求
  携带 `cf-*` 系特征 header），对此类请求强制校验 expose cookie/token；
  `token === undefined` 的免鉴权缺省档**对隧道流量不生效**；本机直连行为零变化。

**`src/serve/daemon-wire.ts`（改）**：host 绑定选项化，但**运行值恒为
LOOPBACK_HOST**（公网流量全部经本机回环由 cloudflared 转入）。

### gui 侧

**`gui/src/components/.../mobile-expose-dialog.tsx`（新）**：手机图标按钮
（左侧菜单，设置图标左侧）→ 弹窗：URL 文本（可复制）、二维码（`qrcode`
npm 包，前端 canvas 绘制 `https://<url>/c?tk=<token>`）、刷新链接按钮、
开/关隧道开关、状态行（未开启 / 下载中(进度) / 启动中 / 运行中 / 失败(原因+重试)）。
四态渲染 + 副作用全在组件测试覆盖范围（§6）。

**`gui/src/App.tsx`（微调）**：`?tk=` 进入路径（见 §2）；监听 expose
URL 变更帧，弹窗改显「链接已变更，请重新扫码」提示（不自动跳转，cookie
不跨 trycloudflare 子域）。

新依赖：仅 gui 加 `qrcode` 一个前端包。

## 2. 数据流

### 开隧道（电脑端）

```
弹窗点"开启远程控制" → POST /expose/enable
→ ExposeManager: ①确保二进制在位(否则下载,进度上报)
                 ②spawn cloudflared tunnel --url http://127.0.0.1:<port>
                 ③stdout 解析 https://xxxx.trycloudflare.com
                 ④确保长期 token 在位(首次生成并持久化)
                 ⑤状态 running,WS 广播 expose 状态帧
→ 弹窗显示 URL + 二维码
```

### 扫码进入（手机端）

```
扫码打开 /c?tk=<token> → gui 首屏检测 ?tk=
→ POST /auth/exchange {tk}
→ serve timing-safe 校验 → Set-Cookie(HttpOnly, Secure, SameSite=None, 30天)
→ gui history.replaceState 清掉 ?tk=
→ REST 走 cookie；WS 以同一 cookie 凭证建立
  （本机 gui 的 WS 子协议 bearer.<token> 路径不动）
→ 进入现有 gui 界面
```

token 只出现一次于 URL（会被隧道访问日志记录），交换后 URL 立即清空，
token 权威副本仅存 serve 数据目录。

### 状态同步与关闭

- expose 开/关/URL 变化经现有 WS 事件帧机制广播（新增一种事件类型），
  弹窗开着时实时更新。
- 隧道独立于弹窗存活；关闭弹窗不关隧道。
- disable：kill cloudflared，token 保留。cookie 为 host-only（绑定当前
  trycloudflare 随机子域——公共后缀域无法设置跨子域 cookie），所以同一
  URL 内 30 天免扫码（刷新/断线重连零操作）；URL 变更后 cookie 失效，
  需重新扫码。
- daemon 重启：URL 变化经 WS 广播；gui **不自动跳转**（cookie 不跨
  trycloudflare 子域，跳过去必是未鉴权页），弹窗改显"链接已变更，请
  重新扫码"提示 + 新二维码。

## 3. 安全

1. serve 恒绑 `127.0.0.1`；公网只能经 cloudflared 回环转入。
2. 隧道流量强制鉴权：带 `cf-*` 特征 header 的请求对 auth:true 端点与
   WS 升级一律要求有效 expose cookie/token；静态面（GUI 壳非密钥材料）
   维持免鉴权（台账 Ruling：与本地设计同构，全部数据面已强制鉴权）；
   免鉴权缺省档不生效；本机直连零变化。
3. token 256bit 熵；持久化文件 0600；访问日志过滤 `?tk=` 参数。
4. cookie：`HttpOnly; Secure; SameSite=None`，30 天（随 token 长期档）。
5. token/cookie 校验全走 `crypto.timingSafeEqual`。
6. refresh 即吊销：旧 token/cookie 立即失效。
7. cloudflared 钉版本 + sha256 校验，防供应链篡改。

## 4. 错误处理

| 场景 | 行为 |
|---|---|
| cloudflared 下载失败 | 状态 error，弹窗原因+重试钮；enable 返回明确错误码 |
| 隧道进程崩溃 | 指数退避自动重启；URL 变化则广播更新，token 不变 |
| 5 分钟内崩溃 ≥5 次 | 停止重试，置 failed，弹窗展示错误日志尾部 |
| daemon 重启 | 读持久化 enabled 标志自动重新拉起隧道 |
| URL 过期（临时域名随进程消亡） | 同重启路径：广播新 URL，弹窗提示"链接已变更，请重新扫码"；cookie 为 host-only 不跨子域，旧手机端连接断开后需重扫 |
| 端口未就绪 | daemon 生命周期内 enable 时 server 必已监听，不设专门处理 |

## 5. 不做的事（YAGNI）

- 设备列表/会话追踪、限速失败锁定（256bit token 不可枚举）
- 隧道提供方插件化抽象（只留 ExposeManager 单实现，接口自然可扩展）
- 手机端 PWA/Web Push（后续批次）

## 6. 测试

所有测试不真连 Cloudflare、不真下载二进制（spawn 命令与二进制路径全注入）。

serve（主仓 vitest 全量内）：
1. ExposeManager 单测：enable→解析 URL→running；崩溃→退避重启；
   连崩 5 次→failed；disable→进程回收；重启→持久化状态自动恢复。
   下载函数不测网络，仅单测 hash 校验逻辑。
2. token 生命周期：生成→持久化→重启读回同一值；refresh 后旧值拒绝。
3. 隧道鉴权中间件：隧道 header+无 cookie→401；有效 cookie→放行；
   本机直连无 cookie→维持放行（判别钉："本机零变化"）。
   `/auth/exchange`：对/错 tk；日志过滤 `?tk=`。
4. `daemon-static` 单测扩展：`/c?tk=…` 命中 SPA 兜底正常返回 gui 入口。

gui（锚点 + 组件测试）：
5. 弹窗四态渲染；复制；refresh/enable/disable 调端点。
6. `?tk=` 进入路径：检测→exchange→清参→cookie WS（transport 注入测试）；
   URL 变更帧→弹窗「链接已变更」提示。
7. 现有 18 例 gui 锚点全绿，弹窗对主界面零侵入。

验收判别钉（新钉）：
- "隧道流量免鉴权缺省不生效"（安全底线）
- "本机直连行为零变化"（由原全量测试不破体现）

验证门：主仓 tsc 零错 + 全量测试 0 败 + gui tsc/vite build 绿。

## 7. gui 移动端微调（小批次，随本 spec 交付）

用户确认现有 gui 响应式基础良好，仅：
- 主题选择外置为触屏易达入口
- 部分按钮触控目标 ≥44px 微调
具体站点在实现时以真机/窄屏视口过一遍确认，不做结构性重构。

## 8. 交付批次建议

1. 批A：serve 侧 ExposeManager + token + 隧道鉴权 + `/auth/exchange`（§1 serve、§2、§3、§4）
2. 批B：gui 弹窗 + `?tk=` 进入路径 + URL 变更跳转（§1 gui、§6.5-6.6）
3. 批C：gui 移动端微调（§7）
