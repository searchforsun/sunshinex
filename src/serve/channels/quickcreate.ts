/**
 * 飞书「智能体应用」快速创建协议（2026-11-29 用户裁定「链接通道支持扫码创建应用,预置好权限,
 * 通过后直接使用;默认快速创建」）:飞书开放平台官方**应用注册 Device Flow**（OAuth2 RFC 8628
 * 变体,飞书官方 lark-cli config init --new 同款——internal/auth/app_registration.go 逐字节对齐）:
 *
 *   ① begin :POST https://accounts.feishu.cn/oauth/v1/app/registration
 *             form action=begin&archetype=PersonalAgent&auth_method=client_secret
 *                  &request_user_info="open_id tenant_brand"（匿名,零凭证零资质）
 *             → { device_code, user_code, verification_uri_complete, expire_in, interval }
 *   ② 验证页:https://open.feishu.cn/page/launcher?user_code=<user_code>（用户飞书扫码/浏览器
 *             打开,页面「创建飞书智能体应用」点立即创建——飞书按 PersonalAgent 原型**自动完成
 *             应用配置**）
 *   ③ poll  :同端点 action=poll&device_code=...（interval 秒一次;expires_in 窗口内）
 *             → 授权完成即回 { client_id(=App ID), client_secret(=App Secret), user_info }
 *
 * 本模块=纯协议封装（fetch 可注入,单测锚点）:begin/poll 两调用的请求形与响应归一,零状态——
 * 轮询循环由 GUI 持有（daemon 无状态中继,凭证只过境不落盘,落盘走既有 PUT /settings/channels）。
 */

/** 飞书品牌注册端点（lark 品牌见同路径 accounts.larksuite.com;首发只接飞书）。
 *  shortcut: 供应商绑死飞书单家——/channels/quick-create/* 路由与协议均无 provider 段;第二家
 *  （如 Telegram device flow）接入时,路由加 provider 段并参数化端点/协议适配（升级条件=第二家
 *  快建立项,届时本注记随改造删除） */
const REGISTRATION_ENDPOINT = 'https://accounts.feishu.cn/oauth/v1/app/registration';

/** begin 请求默认预算(秒;实测 3600)与轮询间隔默认/上限(秒)——服务端值缺席时兜底 */
const DEFAULT_EXPIRES_IN = 3600;
const DEFAULT_INTERVAL = 5;
const MAX_INTERVAL = 60;

export interface QuickCreateBegin {
  deviceCode: string;
  userCode: string;
  /** 验证页完整链接（GUI 渲染二维码+可点链接;用户在此页确认创建） */
  verifyUrl: string;
  expiresInSeconds: number;
  intervalSeconds: number;
}

export type QuickCreatePoll =
  | { state: 'pending' }
  | { state: 'success'; appId: string; appSecret: string; openId?: string; tenantBrand?: string }
  | { state: 'denied' }
  | { state: 'expired' }
  | { state: 'error'; message: string };

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** form 表单 POST 单点(begin/poll 同形)——只判 HTTP/解析层:poll 协议以 error 字段承载**正常
 *  轮询词汇**(authorization_pending 等),字段级分类交回调用方,此处不得见 error 即抛 */
async function postForm(fetchImpl: FetchLike, form: Record<string, string>): Promise<{ status: number; rec: Record<string, unknown> }> {
  const resp = await fetchImpl(REGISTRATION_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await resp.text());
  let data: unknown;
  try {
    data = JSON.parse(body) as unknown;
  } catch {
    throw new Error(`feishu quick-create: HTTP ${resp.status} – response not JSON`);
  }
  if (data === null || typeof data !== 'object') throw new Error(`feishu quick-create: HTTP ${resp.status} – response not JSON`);
  return { status: resp.status, rec: data as Record<string, unknown> };
}

const str = (rec: Record<string, unknown>, key: string): string => {
  const v = rec[key];
  return typeof v === 'string' ? v : '';
};
const int = (rec: Record<string, unknown>, key: string, fallback: number): number => {
  const v = rec[key];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
};

/** ① begin:起一注册会话（无副作用——用户在验证页确认前飞书不建任何应用;expires 到点自然作废） */
export async function feishuQuickCreateBegin(fetchImpl: FetchLike): Promise<QuickCreateBegin> {
  const { status, rec } = await postForm(fetchImpl, {
    action: 'begin',
    archetype: 'PersonalAgent',
    auth_method: 'client_secret',
    request_user_info: 'open_id tenant_brand',
  });
  if (!status.toString().startsWith('2') || rec['error'] !== undefined) {
    const desc = typeof rec['error_description'] === 'string' ? rec['error_description'] : undefined;
    const err = typeof rec['error'] === 'string' ? rec['error'] : undefined;
    throw new Error(desc ?? err ?? `feishu quick-create: HTTP ${status}`);
  }
  const deviceCode = str(rec, 'device_code');
  if (deviceCode === '') throw new Error('feishu quick-create: response missing device_code');
  const userCode = str(rec, 'user_code');
  const verifyUrl =
    str(rec, 'verification_uri_complete') !== ''
      ? str(rec, 'verification_uri_complete')
      : `${str(rec, 'verification_uri')}${str(rec, 'verification_uri').includes('?') ? '&' : '?'}user_code=${encodeURIComponent(userCode)}`;
  return {
    deviceCode,
    userCode,
    verifyUrl,
    expiresInSeconds: int(rec, 'expire_in', int(rec, 'expires_in', DEFAULT_EXPIRES_IN)),
    intervalSeconds: Math.min(int(rec, 'interval', DEFAULT_INTERVAL), MAX_INTERVAL),
  };
}

/** ③ poll:按 device_code 轮询一次——授权完成回凭证(pending/slow_down 归 pending,由 GUI 按自身
 *  节奏继续;denied=用户拒绝;expired=设备码过期),其余为可读 error */
export async function feishuQuickCreatePoll(deviceCode: string, fetchImpl: FetchLike): Promise<QuickCreatePoll> {
  let rec: Record<string, unknown>;
  try {
    rec = (await postForm(fetchImpl, { action: 'poll', device_code: deviceCode })).rec;
  } catch (e) {
    // 传输/解析失败:GUI 可重试面——归 error 带原文,不打断轮询循环的语义由 GUI 决定
    return { state: 'error', message: e instanceof Error ? e.message : String(e) };
  }
  const appId = str(rec, 'client_id');
  const appSecret = str(rec, 'client_secret');
  if (appId !== '' && appSecret !== '') {
    const userInfo = rec['user_info'];
    const openId = typeof userInfo === 'object' && userInfo !== null && typeof (userInfo as Record<string, unknown>)['open_id'] === 'string'
      ? (userInfo as Record<string, unknown>)['open_id'] as string
      : undefined;
    const tenantBrand = typeof userInfo === 'object' && userInfo !== null && typeof (userInfo as Record<string, unknown>)['tenant_brand'] === 'string'
      ? (userInfo as Record<string, unknown>)['tenant_brand'] as string
      : undefined;
    return { state: 'success', appId, appSecret, ...(openId !== undefined ? { openId } : {}), ...(tenantBrand !== undefined ? { tenantBrand } : {}) };
  }
  switch (str(rec, 'error')) {
    case '': // 无 error 且凭证未齐(协议中间态):继续轮询
      return { state: 'pending' };
    case 'authorization_pending':
    case 'slow_down':
      return { state: 'pending' };
    case 'access_denied':
      return { state: 'denied' };
    case 'expired_token':
    case 'invalid_grant':
      return { state: 'expired' };
    default:
      return { state: 'error', message: str(rec, 'error_description') || str(rec, 'error') };
  }
}
