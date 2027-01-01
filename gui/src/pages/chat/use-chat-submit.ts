import { useCallback, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Connection } from '../../connection';
import { applyChatEvent, appendUserMessage } from '../../chat-reducer';
import { isLocalImageRef, materializeImageRefs } from '../../images-cache';
import { isSubmitBusy } from '../../ui-util';
import { expandFileRefs, expandRefContents } from './mention';
import { expandEntityRefs, type EntityRef } from '../../components/entity-ref';
import { expandRefNames, type RefEntries } from '../../ref-palette';
import type { SurfaceActionPayload } from '../../../../src/types';

/** §7 提交路径单点(D32 第六批批F-7a 自 Chat.tsx 平移):idle→submit/running→steer;
 *  /btw /side 拦截/命令通道 supported 白名单/失败倒 error 条再 rethrow(编辑卡保卡
 *  保草稿)。send=Enter 分流壳;interrupt=停止。submitTextRef 赋值留宿主(事件 hook 消费面)。
 *  图片附件:submitText 第二参 images(dataURL 列)——随 submit/steer 透传;携图时
 *  跳过 /btw·命令通道(命令/旁路面不承载图片,直走 sessionSubmit——daemon plan-arm 提交通道
 *  自行分流),空文+纯图合法(图片即消息)。
 *  计划模式(无感化):/plan 系命令照走命令通道(命令是底层实现,GUI 只是渲染层,
 *  不在上层拦截底层命令)。/plan 命令成功后由宿主回调同步 sessMode pill 显示(渲染层跟随,
 *  不改底层命令语义)。 */
export function useChatSubmit(deps: {
  readonly conn: Connection;
  readonly sessionId: string;
  readonly running: boolean;
  readonly sessMode: 'read-only' | 'acceptEdits' | 'full-access' | 'plan';
  readonly root: string | undefined;
  readonly resolveFileRef: (name: string) => string | undefined;
  /** 元素/终端片段引用账本(token→全量内容,发送期展开) */
  readonly refContents: ReadonlyMap<string, string>;
  /** 实体引用账本（会话/子智能体/后台命令 chip：⟦   显示名⟧ → EntityRef，发送期展开为标准 Markdown 链接） */
  readonly entityRefs?: ReadonlyMap<string, EntityRef>;
  /** $/# 引用目录(名称插入口径):草稿插的是名称,发送期按目录还原成 id */
  readonly refEntries?: RefEntries;
  readonly cmdData: { commands: string[]; descriptions: Record<string, string>; supported: string[] } | null;
  /** /commands 在途/已决 Promise 取用(接力窗根修):清单未达时门控 await 它再判,
   *  不再把 null 当「非命令」静默降级纯文本;缺省(测试桩/旧调用面)=不等待,行为同旧 */
  readonly getCmdDataReady?: () => Promise<{ commands: string[]; descriptions: Record<string, string>; supported: string[] } | null>;
  /** 命令回显对账(「发送命令看不到,切换后才看到」):命令派发成功后 ~900ms 轻量
   *  重播种核对——WS 帧偶发未达时命令行只落账不上屏,靠此自动补齐;帧已到则 seedSig 判同零成本 */
  readonly onCommandEcho?: () => void;
  /** 命令乐观回显登记(「同步命令先显气泡再出结果,用户以为卡了」):命令
   *  派发即本地回显气泡(idle),daemon 在命令完成后才产 journal user 行——期间 reseed 快照
   *  可能尚无该行,登记面供重播种后补显(行已在则清登记),双气泡由快照整替天然收敛;
   *  opts.protocol=协议命令形态(cmd mdlink):零本地回显,登记只供帧核销/尾窗对账(2026-12-27) */
  readonly onCommandPendingEcho?: (text: string, opts?: { protocol?: boolean }) => void;
  readonly setChat: Dispatch<SetStateAction<import('../../chat-reducer').ChatState>>;
  readonly onSideChat?: (insert?: string, insertContent?: string, opts?: { autoSend?: boolean }) => void;
  readonly refreshQueued: () => void;
  readonly input: string;
  /** composer 待发图片附件(dataURL 列,≤8 张;用户气泡落屏才清) */
  readonly images: string[];
  /** 空闲发送点击即调(提交发出前):宿主立即置发送钮 loading 并登记输入快照/气泡基线 */
  readonly onSendStart?: (info: { rawText: string; rawImages: string[] }) => void;
  /** 发送失败(提交 Promise 拒绝):解除立即 loading;输入内容由气泡/错误判据保留或清空 */
  readonly onSendFailed?: () => void;
  /** 当前编辑中的队列行 seq:非空时 composer 发送=原地提交该队列条(editSteer)，不新发消息 */
  readonly editSteerSeq?: number | null;
  /** 队列发送(运行中入队/editSteer 提交)点击即调:宿主置发送钮 loading 并登记输入快照 */
  readonly onQueueSendStart?: (info: { rawText: string; rawImages: string[] }) => void;
  /** 正常队列发送成功(daemon 已入队):宿主清输入/附件并收 loading */
  readonly onQueueSendDone?: () => void;
  /** 队列发送失败:宿主收 loading,保留输入供重试 */
  readonly onQueueSendFailed?: () => void;
  /** 队列编辑提交成功:宿主回填暂存草稿并退出编辑态+收 loading */
  readonly onQueueEditDone?: () => void;
  /** 队列编辑提交失败:宿主收 loading 并保编辑态/输入 */
  readonly onQueueEditFailed?: () => void;
  /** 不产生主链用户气泡的发送路径(/btw /side 转辅助会话):输入即刻消费,loading 同收 */
  readonly onSendConsumed?: () => void;
  /** idle 提交撞 busy 409 转队列成功:队列条即反馈,输入消费、loading 同收 */
  readonly onSendQueued?: () => void;
  /** 命令通道派发收口(命令无 run 时间线):解除点击 loading */
  readonly onCommandDone?: () => void;
  /** 提交被接受回调(等待模型待态):idle 提交成功 resolve 即调——宿主据此时点
   *  起待态计时,run-open 落地(run 条出现)即收——命令通道不调(命令无 run-open,调了=永转) */
  readonly onAccepted?: () => void;
  /** 发送拦截(「转圈时应该阻止发送,防止 409」):等待模型待态/提交在途期
   *  Enter 与发送钮一律不发(输入保留);运行中不在此列(运行中=steer 排队语义合法) */
  readonly sendBlocked?: boolean;
  /** 计划模式 pill 同步回调:/plan 系命令成功后由宿主更新 sessMode 显示 */
  readonly onPlanModeChanged?: (mode: 'read-only' | 'acceptEdits' | 'full-access' | 'plan') => void;
  /** 队列暂停联动：停止钮中断时置 daemon 队列暂停态+本地横幅;可缺省(测试桩/辅助会话) */
  readonly onInterrupted?: () => void;
}): {
  submitText: (text: string, images?: string[]) => Promise<void>;
  /** 模型 UI 动作等程序提交面:纯用户轮次(跳过 composer 展开与斜杠//btw//side 拦截) */
  submitPlainText: (text: string, images?: string[], surfaceAction?: SurfaceActionPayload) => Promise<void>;
  send: () => void;
  interrupt: () => Promise<void>;
} {
  const { conn, sessionId, running, sessMode, root, resolveFileRef, refContents, entityRefs, refEntries, cmdData, getCmdDataReady, onCommandEcho, onCommandPendingEcho, setChat, onSideChat, refreshQueued, input, images, onSendStart, onSendFailed, editSteerSeq, onQueueSendStart, onQueueSendDone, onQueueSendFailed, onQueueEditDone, onQueueEditFailed, onSendConsumed, onSendQueued, onCommandDone, onAccepted, sendBlocked, onPlanModeChanged, onInterrupted } = deps;
/** 发送期展开单点(composer 发送/队列编辑提交同源) */
const expandComposer = useCallback(
  (text: string): string => {
    const withEntities = entityRefs !== undefined ? expandEntityRefs(text, entityRefs) : expandEntityRefs(text);
    const named = refEntries !== undefined ? expandRefNames(withEntities, refEntries) : withEntities;
    return expandRefContents(expandFileRefs(named, root, resolveFileRef), refContents).trim();
  },
  [entityRefs, refEntries, root, resolveFileRef, refContents],
);
/** §7 提交路径单点(idle→submit/running→steer):composer 与编辑卡共用。
 *  本地回显新条,失败倒 error 条(既有逻辑)再 rethrow——编辑卡借 Promise 结果保卡保草稿
 *  (spec §9:提交失败草稿不丢);成功 resolve;空文本且无图 resolve 忽略 */
const submitText = useCallback(
  (text: string, imgs?: string[]): Promise<void> => {
    // 队列/历史编辑回填的 images-cache 本地路径在提交面统一转 dataURL（HTTP 面只收 dataURL）
    if (imgs !== undefined && imgs.some(isLocalImageRef)) {
      return materializeImageRefs(conn, root, imgs).then(
        (resolved) => submitText(text, resolved),
        (err: unknown) => {
          setChat((c) => applyChatEvent(c, { type: 'error', text: err instanceof Error ? err.message : String(err), ts: Date.now() }));
          throw err;
        },
      );
    }
    const hasImages = imgs !== undefined && imgs.length > 0;
    // G14.124 @短写 → md 绝对链接(模型/正文/气泡统一 md 链接口径);命令面(/开头)不展开
    // 名称→id(「发送给 agent 时再拼上 id」):$名称/#名称 按目录还原成 id,
    // 模型契约不变(名称只是输入框的显示层);目录未装载=原样(len 零变化)
    // 实体 chip:⟦   显示名⟧ → [显示名](绝对路径或语义协议)（会话 .jsonl 直达模型 read 面）
    const expanded = expandComposer(text);
    const trimmed = expanded.trim();
    if (trimmed === '' && !hasImages) return Promise.resolve();
    // G14.29:/btw /side 输入拦截——开辅助对话旁路标签(Codex 同款;不占主链提交面);携图不拦(图片走主链)
    // 2026-12-26 用户裁定「直接自动打开辅助会话,发送到辅助会话中」：带参=开签即自动直发
    // (问题文本已经上方主链展开管线,直传辅助面首问 autoSend);裸命令=仅开签。
    // 两形态并存:手打斜杠文本 `/btw ...` 与面板确认后的 cmd 芯片展开 `[btw](cmd:btw)`(两段回车
    // 确认后提交面即此形态)——都拦;daemon 对 cmd mdlink 不识别(不在 COMMAND_SUPPORT)回落纯文本,
    // 故拦截必须 GUI 前置
    if (!hasImages) {
      const mSide = /^\/(btw|side)(?:[ 	]+([\s\S]*))?$/.exec(trimmed)
        ?? /^\[(btw|side)\]\(cmd:\1\)(?:[ \t]+([\s\S]*))?$/.exec(trimmed);
      if (mSide !== null) {
        const question = (mSide[2] ?? '').trim();
        if (question !== '') onSideChat?.(question, undefined, { autoSend: true });
        else onSideChat?.();
        onSendConsumed?.();
        return Promise.resolve();
      }
    }
    // 命令通道判定:**内置命令 /plan 恒识别为命令,不依赖 cmdData**——cmdData 异步
    // 在途/未加载时 isCommand 误 false → /plan 被当普通文本发给模型(用户实测根因)。/plan 是计划
    // 模式底层命令,恒走命令通道(底层承载);其余 / 词仍依赖 cmdData(skills/未知名回落纯文本)
    const cmdName = /^\/([a-z][\w-]*)/i.exec(trimmed)?.[1]?.toLowerCase() ?? '';
    const isBuiltinPlan = cmdName === 'plan';
    // 「要识别成纯命令;非法命令当普通文本发布」终版:预判只做**形状**识别
    // (/ 词形状即进命令门),参数合法性在 runWith 按**服务端 /commands 载荷分类**(argless/freeText,
    // D125 单点——与 commandLineFromProtocol 同源,本地集合退役);载荷未达=门控等待既有纪律。
    const argsAfter = trimmed.replace(/^\/[a-z][\w-]*/i, '').trim();
    const hasSecondCmdToken = /(^|\s)\/[a-zA-Z][\w-]/.test(argsAfter);
    const looksLikeCommand = !running && !hasImages && /^\/[a-z][\w-]*(\s|$)/i.test(trimmed);
    // 命令协议 mdlink：daemon 会系统层拦截执行——GUI 侧预判只用于「不做本地乐观回显」，
    // 避免本地回显 + daemon 命令气泡双条。参数合法性口径与服务端 commandLineFromProtocol 同源。
    const protoM = /^\s*\[[^\]\n]+\]\(cmd:([^)\s]+)\)(?:\s+([\s\S]*))?$/.exec(trimmed);
    const protoName = (protoM?.[1] ?? '').toLowerCase();
    const protoArgs = (protoM?.[2] ?? '').trim();
    const looksLikeProtocolCommand = !running && !hasImages && protoM !== null
      && /^[a-z0-9][a-z0-9-]*$/.test(protoName);
    // 门控数据解析单点(「发 / 系统命令不立即生效/显示」根修):/commands
    // 清单在途时**等它落定再判**,不再拿 null 当「非命令」静默降级纯文本——新会话接力窗
    // (建座即提交)必中:Chat 挂载与 /commands fetch 同拍,播种完成早于应答。/plan 当年为此
    // 修过硬编码旁路,其余命令仍中招。仅在「需要清单而清单未达」时走异步等待;其余路径保持
    // 原同步形态(编辑卡/待态时序锚不动的纪律)
    const needsGate = (looksLikeCommand || looksLikeProtocolCommand) && !isBuiltinPlan && cmdData === null && getCmdDataReady !== undefined;
    const runWith = (cd: { commands: string[]; descriptions: Record<string, string>; supported: string[]; argless?: string[]; freeText?: string[] } | null): Promise<void> => {
      // 参数合法性单点（D125）：服务端载荷 argless/freeText 分类——与 commandLineFromProtocol
      // 同源零漂移。旧 daemon 缺字段=宽松降级(shortcut: 旧 daemon 退役后转必选):形状不拦,
      // supported 内即按命令派发——真实合法性仍由 daemon 提交面强制,错判面仅乐观回显余波
      const argless = new Set((cd?.argless ?? []).map((c) => c.replace(/^\//, '').toLowerCase()));
      const freeText = new Set((cd?.freeText ?? []).map((c) => c.replace(/^\//, '').toLowerCase()));
      const hasLegality = cd?.argless !== undefined;
      const shapeIllegal = hasLegality
        && ((argless.has(cmdName) && argsAfter !== '') || (!argless.has(cmdName) && !freeText.has(cmdName) && hasSecondCmdToken));
      const protoShapeIllegal = hasLegality
        && ((argless.has(protoName) && protoArgs !== '') || (!argless.has(protoName) && !freeText.has(protoName) && /(^|\s)\/[a-zA-Z][\w-]/.test(protoArgs)));
      const isCommand = looksLikeCommand && !shapeIllegal && (isBuiltinPlan || (cd?.supported.some((c) => c.toLowerCase() === `/${cmdName}`) ?? false));
      // 协议命令=服务端 supported 清单内的整条 cmd 链接（daemon 拦截执行，不投模型）
      const isProtocolCommand = looksLikeProtocolCommand && !protoShapeIllegal && (cd?.supported.some((c) => c.toLowerCase() === `/${protoName}`) ?? false);
      const commandish = isCommand || isProtocolCommand;
      const optimisticEcho = (): void => {
        // 协议命令同权乐观回显(2026-12-27 用户报障「新会话发系统命令先显示运行中,气泡迟到」根修):
        // 回显 t0 占位=气泡恒先于运行行;权威 user 帧到达时按登记精确摘回显(帧丢失由帧洞审计 reseed 纠序),
        // 与斜杠命令同一机制——零回显的旧协议形态只靠迟到帧/reseed 出泡=顺序倒挂
        if (!running) setChat((c) => appendUserMessage(c, trimmed, undefined, imgs));
      };
      // 普通提交：回执 compacting=true 时 daemon 会先广播压缩中提示、压缩完成后再 pump user 帧落气泡
      // （避免用户气泡先于压缩提示出现）；非压缩路径保持本地乐观回显；失败照旧保留回显并抛错。
      let fellBackToQueue = false;
      const submitUser = (): Promise<void> => {
        const req = hasImages ? conn.sessionSubmit(sessionId, trimmed, imgs) : conn.sessionSubmit(sessionId, trimmed);
        return req.then(
          (res) => {
            if (res?.compacting !== true) optimisticEcho();
            refreshQueued();
          },
          (err: unknown) => {
            // 临界窗收口(2026-12-22 用户裁定「上一个会话刚结束就发新消息撞 409,不报」)：
            // GUI 已视 idle 而 daemon 仍在收束尾窗,busy 409 不倒错误条——转队列语义承接
            // (steer 入队,轮收束 daemon 自动发出,user 回显帧落气泡;运行中入队不本地回显既有裁定)。
            // steer 也失败(连接断/daemon 不可达)才回显+原样上抛,错误条照旧可见
            if (isSubmitBusy(err)) {
              return conn.sessionSteer(sessionId, trimmed, imgs).then(
                () => {
                  fellBackToQueue = true;
                  refreshQueued();
                  onSendQueued?.();
                },
                () => {
                  optimisticEcho();
                  throw err;
                },
              );
            }
            optimisticEcho();
            throw err;
          },
        );
      };
      const dispatch = (): Promise<void> => {
        if (running) return conn.sessionSteer(sessionId, trimmed, imgs).then(() => refreshQueued());
        // 携图/命令/idle 三路:成功侧刷 chips(409 回退穿插时排队文本即时现身输入框上侧,
        // 显示时机裁定);**失败侧原样上抛**(错误条语义不变——吞掉即「提交失败不可见」回归)
        if (hasImages) return submitUser();
        if (isCommand) {
          // G14.213 skills 回归纯文本:仅「daemon supported 清单内」的 / 词走命令通道,skills/
          // 未知名一律当普通文本提交(系统提示词 skills 清单含「/skill-id 引用优先加载」提示,
          // 模型自主判断)。此前一律先试命令通道、报文含 unsupported 才回落——daemon 现回 400
          // 报文不带该字样,回落失效直接倒错误条(「还是识别成命令了」)
          optimisticEcho(); // 同步命令先显气泡再出结果（daemon journal user 行命令完成才落）
          onCommandPendingEcho?.(trimmed); // 乐观回显登记(重播种快照缺行时补显,行已在则清)
          return conn
            .runCommand(sessionId, trimmed)
            .catch(async (err: unknown) => {
              const msg = err instanceof Error ? err.message : String(err);
              if (!/unsupported|400|bad request/i.test(msg)) throw err; // busy 等真实失败照常倒 error 条
              await conn.sessionSubmit(sessionId, trimmed); // 清单过期兜底:命令通道拒即回退纯文本
            })
            .then(() => {
              refreshQueued();
              onCommandEcho?.(); // 回显对账(见 onCommandEcho 注):帧丢了 ~900ms 后自动补齐
            });
        }
        return submitUser();
      };
      // 计划模式 arm 竞窗收口:pill 乐观置选与 daemon setMode 异步在途的窗口内提交,
      // 先补 arm(快路径幂等恒 ok)再提交/入队,armed 拦截在 daemon submit 单点兜住;命令词不补。
      // 仅 plan 模式走「先 arm 后发」(微任务有序);非 plan 路径保持原同步形态(编辑卡/待态时序锚不动的纪律)
      const ensureArm: Promise<void> = sessMode === 'plan' && !commandish
        ? conn.setSessionMode(sessionId, 'plan').catch(() => undefined)
        : Promise.resolve();
      // G14.89 运行中入队不本地回显:气泡等轮收束自动发送时由 submit 回显(队列语义=还没发生);
      // idle 提交即发生,照旧回显。「同步命令先显气泡再出结果」:命令通道
      // 并入 idle 本地回显(daemon 的 journal user 行要等命令完成才落,期间无帧无气泡=用户以为
      // 卡了);快照缺行由 onCommandPendingEcho 登记面在重播种后补显,双气泡由快照整替收敛。
      // 协议命令例外：daemon 在 runCommand 起点就 pump user 行（即时气泡），本地
      // 乐观回显会多一条——跳过本地回显，气泡只由服务端命令气泡提供。登记照挂
      // （2026-12-27「新会话看不到目标用户气泡」加固:命令帧偶发未达是既有已知瞬态,
      // 协议形态此前零登记=帧丢了无对账无合入,气泡缺到重进;登记后实时核销臂/900ms
      // 尾窗对账/重播种补显三面照常兜住,行在档即幂等收敛）。
      let req: Promise<void>;
      if (sessMode === 'plan' && !commandish) req = ensureArm.then(dispatch);
      else req = dispatch();
      if (isProtocolCommand) onCommandPendingEcho?.(trimmed, { protocol: true });
      // /plan 系命令成功后同步 sessMode pill 显示(渲染层跟随,不改底层命令语义)
      if (/^\/plan\b/.test(trimmed) && !hasImages) {
        const isOff = trimmed.trim() === '/plan off';
        void req.then(() => {
          onPlanModeChanged?.(isOff ? 'acceptEdits' : 'plan');
        });
      }
      return req.then(
        () => {
          if (commandish) {
            onCommandEcho?.(); // 命令回显对账(协议形态同兜:帧丢 900ms 尾窗合入/重播种补显)
            onCommandDone?.(); // 命令无 run 时间线:派发收口即解除点击 loading
          }
          if (!running && !commandish && !fellBackToQueue) onAccepted?.();
        },
        (err: unknown) => {
          setChat((c) => applyChatEvent(c, { type: 'error', text: err instanceof Error ? err.message : String(err), ts: Date.now() }));
          throw err;
        },
      );
    };
    if (!needsGate) return runWith(cmdData);
    return (getCmdDataReady?.() ?? Promise.resolve(null)).then(runWith, () => runWith(null));
  },
  [conn, sessionId, running, sessMode, root, resolveFileRef, expandComposer, cmdData, getCmdDataReady, onCommandEcho, onCommandPendingEcho, onSendConsumed, onSendQueued, onCommandDone, onAccepted, onPlanModeChanged],
);
/** 程序来源的纯用户轮次(模型 UI action 回传):文本原样提交——不走 composer 展开、
 *  不拦截 /btw /side、不把 /plan 等斜杠文本送进命令通道;idle submit / running steer /
 *  busy 409 转队列 / 乐观回显 / 错误条语义与 composer 提交一致。 */
const submitPlainText = useCallback(
  (text: string, plainImages?: string[], surfaceAction?: SurfaceActionPayload): Promise<void> => {
    const trimmed = text.trim();
    if (trimmed === '') return Promise.resolve();
    const imgs = plainImages !== undefined && plainImages.length > 0 ? plainImages : undefined;
    const optimisticEcho = (): void => {
      if (!running) setChat((c) => appendUserMessage(c, trimmed, undefined, imgs, surfaceAction));
    };
    let fellBackToQueue = false;
    const submitUser = (): Promise<void> =>
      conn.sessionSubmit(sessionId, trimmed, imgs, surfaceAction).then(
        (res) => {
          if (res?.compacting !== true) optimisticEcho();
          refreshQueued();
        },
        (err: unknown) => {
          if (isSubmitBusy(err)) {
            return conn.sessionSteer(sessionId, trimmed, imgs, surfaceAction).then(
              () => {
                fellBackToQueue = true;
                refreshQueued();
              },
              () => {
                optimisticEcho();
                throw err;
              },
            );
          }
          optimisticEcho();
          throw err;
        },
      );
    const dispatch = (): Promise<void> => (running ? conn.sessionSteer(sessionId, trimmed, imgs, surfaceAction).then(() => refreshQueued()) : submitUser());
    const ensureArm: Promise<void> = sessMode === 'plan' ? conn.setSessionMode(sessionId, 'plan').catch(() => undefined) : Promise.resolve();
    const req = sessMode === 'plan' ? ensureArm.then(dispatch) : dispatch();
    return req.then(
      () => {
        if (!running && !fellBackToQueue) onAccepted?.();
      },
      (err: unknown) => {
        setChat((c) => applyChatEvent(c, { type: 'error', text: err instanceof Error ? err.message : String(err), ts: Date.now() }));
        throw err;
      },
    );
  },
  [conn, sessionId, running, sessMode, setChat, refreshQueued, onAccepted],
);
const sendInFlightRef = useRef(false);
const send = (): void => {
    if (sendBlocked === true || sendInFlightRef.current) return;
    const text = input.trim();
    if (text === '' && images.length === 0) return;
    if (editSteerSeq !== undefined && editSteerSeq !== null) {
      // 编辑队列条:发送=原地提交该队列条(editSteer 文本+图片替换),不发新消息
      const expanded = expandComposer(text);
      if (expanded === '' && images.length === 0) return;
      const rawImages = images;
      sendInFlightRef.current = true;
      onQueueSendStart?.({ rawText: input, rawImages });
      conn.editSteer(sessionId, editSteerSeq, expanded, rawImages).then(
        () => {
          sendInFlightRef.current = false;
          refreshQueued();
          onQueueEditDone?.();
        },
        (err: unknown) => {
          sendInFlightRef.current = false;
          setChat((c) => applyChatEvent(c, { type: 'error', text: err instanceof Error ? err.message : String(err), ts: Date.now() }));
          onQueueEditFailed?.();
        },
      );
      return;
    }
    if (running) {
      // 运行中入队:点击即 loading,输入/附件保留到 daemon 接受入队后再清;失败保留输入
      const rawImages = images;
      sendInFlightRef.current = true;
      onQueueSendStart?.({ rawText: input, rawImages });
      submitText(text, images).then(
        () => { sendInFlightRef.current = false; onQueueSendDone?.(); },
        () => { sendInFlightRef.current = false; onQueueSendFailed?.(); },
      );
      return;
    }
    // 空闲发送:点击即 loading;输入/图片保留到用户气泡真正落屏,宿主按快照比对清空;
    // loading 持续到运行中时间线(run 条)出现或失败/命令收口
    const rawImages = images;
    sendInFlightRef.current = true;
    onSendStart?.({ rawText: input, rawImages });
    submitText(text, images).then(
      () => { sendInFlightRef.current = false; },
      () => { sendInFlightRef.current = false; onSendFailed?.(); },
    );
};
const interrupt = (): Promise<void> => {
    onInterrupted?.(); // 队列暂停联动（「中断同时暂停队列,不要自动发出」）
    return conn.sessionInterrupt(sessionId).catch((err: unknown) => {
      setChat((c) => applyChatEvent(c, { type: 'error', text: err instanceof Error ? err.message : String(err), ts: Date.now() }));
    });
};
  return { submitText, submitPlainText, send, interrupt };
}
