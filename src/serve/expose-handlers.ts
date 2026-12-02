/**
 * 手机远程访问 REST/鉴权域件（D119 批3 自 daemon.ts 外提,行为零变化）：expose 五端点（单消费槽
 * exchange+四薄委托 ExposeManager）+隧道请求鉴权分支+消费端失效臂一条域一个文件（channels/handlers
 * 先例同形,schedulesHandlerIo/cacheIo io 注入模式同款）。槽位态（exposeConsumer）与 token 内存镜像
 * 留 daemon——鉴权热路径与路由域共用,经 io 注入读写（daemon 持单点,热载/失效面同步不漂移）。
 */
import type http from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import { consumerCookieOf, cookieTokenOf, EXPOSE_CONSUMER_COOKIE, EXPOSE_COOKIE, mintConsumerId, verifyExposeToken } from './expose';
import type { ExposeManager, ExposeSnapshot } from './expose';
import type { WsHub } from './daemon-ws';

/** expose 双 cookie（token+消费端身份）长效期（30 天，秒）：/auth/exchange 下发面单点——
 *  链接面月级有效，过期后重新扫码取新 token */
const EXPOSE_COOKIE_MAX_AGE_S = 2_592_000;

/** 触点面（schedulesHandlerIo/cacheIo/channelsHandlerIo 同模式）：send/readJson 复用 daemon 单点,
 *  expose/wsHub 注入单例,token/槽位经函数注入读写（daemon 内存权威,本域零旁路） */
export interface ExposeHandlerIo {
  send(res: http.ServerResponse, status: number, body: object): void;
  readJson(req: http.IncomingMessage): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }>;
  expose: ExposeManager;
  wsHub: WsHub;
  /** token 内存镜像读（status 端点附 token 拼链接面） */
  exposeToken(): string | undefined;
  /** token 热载（变更型路由 handler 后同步单点——daemon reloadExposeState） */
  reloadExposeState(): void;
  /** 单消费槽位读（鉴权分支/手机连接态判据） */
  consumer(): string | undefined;
  /** 单消费槽位写（exchange 接管/expire 清槽） */
  setConsumer(consumer: string | undefined): void;
}

/** 手机端连接态（反馈轮 2026-11-30）：消费端槽位在座且有存活隧道 WS——GUI 状态卡据此显示
 *  「手机已连接/未连接」；帧面/status 应答双源同参（守卫帧先于 transition 落值的实测定） */
export function phoneConnected(io: ExposeHandlerIo): boolean {
  return io.consumer() !== undefined && io.wsHub.hasLiveConsumer();
}

/** 隧道请求鉴权（authorizeHttp 的 cf-ray 分支,daemon 注入后两形鉴权同源）：token cookie 有效
 *  **且** sx_expose_con 与服务端槽位相等——token 证明「持有效链接」、槽位证明「是当前消费端」
 *  （单消费槽反馈轮：旧消费端在新消费端 exchange 接管后 REST 全面 401,WS 由踢线臂 4001 关闭） */
export function authorizeTunnelRequest(io: ExposeHandlerIo, headers: IncomingHttpHeaders): boolean {
  const ck = cookieTokenOf(headers);
  const tk = io.exposeToken();
  if (ck === undefined || tk === undefined) return false;
  const consumer = consumerCookieOf(headers);
  const slot = io.consumer();
  if (consumer === undefined || slot === undefined || consumer !== slot) return false;
  return verifyExposeToken(ck, tk);
}

/** 隧道消费端全量失效（反馈轮 2026-11-29 单消费槽执行臂）：清内存槽 + 踢全部隧道 WS（4001）。
 *  触发点=enable（重生/冷启一律——旧消费端不再被认）/disable/token 轮换；daemon 重启经内存
 *  清零自然失效。本机连接（consumer=undefined）不在踢线面 */
function expireExposeConsumers(io: ExposeHandlerIo): void {
  io.setConsumer(undefined);
  io.wsHub.closeTunnelClients();
}

/** 单条 expose 路由形（daemon Route 的结构子集——params 段本域不用,少参函数可赋多参形态） */
export interface ExposeRoute {
  method: 'GET' | 'POST';
  path: string;
  auth: boolean;
  run: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;
}

/** exchange 单消费槽接管时点的状态帧：换槽+踢线后真值广播——此刻旧消费端 WS 已 4001 关闭、
 *  新消费端 WS 尚未建立,phoneConnected() 恒 false（字段语义=「有消费端身份且 WS 存活」,照实出；
 *  新消费端握手 WS 接入时点由 WsHub.onConsumerConnected 真值广播接棒,桌面/手机弹窗两拍内回绿）。
 *  （D119 批3 前为字面 true 免闪烁——与字段定义不符的语义让位,闪烁窗=新消费端完成握手前的一瞬） */
function takeoverFrame(io: ExposeHandlerIo): { kind: 'expose'; snapshot: ExposeSnapshot; phoneConnected: boolean } {
  return { kind: 'expose', snapshot: io.expose.snapshot(), phoneConnected: phoneConnected(io) };
}

/** expose 路由面：ioOf 每请求取当帧触点面（槽位/token 随路由变更即时生效,零闭包陈旧） */
export function exposeRoutes(ioOf: () => ExposeHandlerIo): ExposeRoute[] {
  return [
    // 远程暴露鉴权面（Task 3）：/auth/exchange 免鉴权换 cookie——body {tk} 经 timing-safe 验证后下发
    // HttpOnly+Secure+SameSite=None host-only 长效 cookie（跨站上下文 cookie 必须 None+Secure 组合；
    // host-only 不带 Domain=）。隧道面浏览器无 Bearer 头载体，cookie 是唯一访问凭证
    { method: 'POST', path: '/auth/exchange', auth: false, run: async (req, res) => {
        const io = ioOf();
        const parsed = await io.readJson(req);
        if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
        const tk = (parsed.body as { tk?: unknown }).tk;
        const slotToken = io.exposeToken();
        if (slotToken === undefined || typeof tk !== 'string' || !verifyExposeToken(tk, slotToken)) {
          io.send(res, 401, { error: 'unauthorized' });
          return;
        }
        // 单消费槽接管（反馈轮 2026-11-29）：铸造消费端 id 双 cookie 下发（con 同属性面），槽位
        // 换新 → 旧消费端 REST 立即 401（authorizeHttp 槽位比对）+ 既有隧道 WS 踢下线（4001，
        // 客户端显示「链接已在其他设备打开」）——「新的上线，旧的下线」在消费端维度对应面
        const consumer = mintConsumerId();
        io.setConsumer(consumer);
        io.wsHub.closeTunnelClients();
        io.wsHub.broadcastFrame(takeoverFrame(io));
        res.setHeader('Set-Cookie', [
          `${EXPOSE_COOKIE}=${encodeURIComponent(slotToken)}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${EXPOSE_COOKIE_MAX_AGE_S}`,
          `${EXPOSE_CONSUMER_COOKIE}=${consumer}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${EXPOSE_COOKIE_MAX_AGE_S}`,
        ]);
        io.send(res, 200, { ok: true });
      } },
    // 远程暴露 REST 面（Task 4，批 A 收官）：四端点薄委托 ExposeManager，统一 {snapshot} 包络
    // （下游 gui 按此对齐；status 在 running 且 token 在场时附 token 字段供 gui 拼 /auth/exchange
    // 链接——预检裁定）。鉴权面 token 同步单点=变更型路由 handler：enable/refresh 各在变更后
    // reloadExposeState 热载内存 token（refreshToken 换 token 不经状态迁移、onChange 不触发，故
    // 不选 onChange 作同步单点——daemon ctor expose 字段注释同此裁定）
    { method: 'GET', path: '/expose/status', auth: true, run: async (_req, res) => {
        const io = ioOf();
        const snapshot = io.expose.snapshot();
        const body: { snapshot: ExposeSnapshot; token?: string; phoneConnected?: boolean; customHost?: string; customToken?: string } = {
          snapshot,
          phoneConnected: phoneConnected(io),
        };
        if (snapshot.status === 'running' && io.exposeToken() !== undefined) body.token = io.exposeToken();
        const customHost = io.expose.getCustomHost();
        if (customHost !== undefined) body.customHost = customHost;
        const customToken = io.expose.getCustomToken(); // 回显面（GUI 眼睛切换显示；auth 端点专属，不入 WS 帧）
        if (customToken !== undefined) body.customToken = customToken;
        io.send(res, 200, body);
      } },
    // 自定义域名隧道配置（2026-12-02）：{host, token} 双字段（dashboard remotely-managed 隧道的
    // 公网主机名 + connector token）；host 空=清除回快速隧道。配置与开关解耦：保存默认关闭、不翻转
    // 现有开关态。{enabled} 单独在场=开关切换（须先有配置）——不 respawn，上层切完联动刷新链接生效。
    // 快照随 transition 重广播，帧面即时可见；应答附 customHost/customToken（token 不入 WS 帧）
    { method: 'POST', path: '/expose/config', auth: true, run: async (req, res) => {
        const io = ioOf();
        const parsed = await io.readJson(req);
        if (!parsed.ok) return io.send(res, parsed.status, { error: parsed.error });
        const body = parsed.body as { host?: unknown; token?: unknown; enabled?: unknown };
        if (body.host !== undefined && typeof body.host !== 'string') return io.send(res, 400, { error: 'host must be a string' });
        if (body.token !== undefined && typeof body.token !== 'string') return io.send(res, 400, { error: 'token must be a string' });
        if (body.enabled !== undefined && typeof body.enabled !== 'boolean') return io.send(res, 400, { error: 'enabled must be a boolean' });
        let r: { ok: true } | { ok: false; error: string };
        if (body.enabled !== undefined && body.host === undefined && body.token === undefined) {
          r = io.expose.setCustomEnabled(body.enabled);
        } else {
          r = io.expose.setCustomDomain(body.host as string | undefined, body.token as string | undefined);
        }
        if (!r.ok) return io.send(res, 400, { error: r.error });
        io.send(res, 200, {
          snapshot: io.expose.snapshot(),
          customHost: io.expose.getCustomHost(),
          customToken: io.expose.getCustomToken(),
        });
      } },
    { method: 'POST', path: '/expose/enable', auth: true, run: async (_req, res) => {
        const io = ioOf();
        const snapshot = await io.expose.enable(); // 异步：running/failed 才 settle（下载/spawn 全程在内）
        io.reloadExposeState(); // token 同步单点（变更型路由 handler，见上注）
        expireExposeConsumers(io); // 链接面变更（重生=URL+token 双换）→ 消费端全量失效重换
        io.send(res, 200, { snapshot });
      } },
    { method: 'POST', path: '/expose/disable', auth: true, run: async (_req, res) => {
        const io = ioOf();
        io.expose.disable();
        expireExposeConsumers(io); // 隧道已关：消费端无消费对象，全量失效
        io.send(res, 200, { snapshot: io.expose.snapshot() });
      } },
    { method: 'POST', path: '/expose/token/refresh', auth: true, run: async (_req, res) => {
        const io = ioOf();
        io.expose.refreshToken();
        io.reloadExposeState(); // token 同步单点（refresh 不触发 onChange——见上注，旧 cookie 即失效）
        expireExposeConsumers(io); // token 轮换 → 旧消费端（旧 cookie）一并失效
        io.send(res, 200, { snapshot: io.expose.snapshot() });
      } },
  ];
}
