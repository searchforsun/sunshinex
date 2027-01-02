/**
 * 可切换适配器（/model 多源多模型单点）：实现 ModelAdapter 的转发外壳——持有者
 * （reactor / 子智能体 runner / 压缩 / 沉淀管线 / banner）引用不变，switchTo 换内芯即时全局生效，
 * 免整 runtime 重建（会话链、账本、MCP 连接现场全保留）。
 * 换模型与换档位同口径（CLAUDE.md §11）：用户级会话参数、整场恒定（对后续任务生效）、
 * 不进提示词、系统侧零自动切换——用户显式触发的跨模型重算事件。
 */
import { ModelAdapter, UsageHooks, LLMConfig, createModelAdapter } from './adapter';
import type { ChatRequest, ChatResult, ReasoningEffort } from '../types';
import type { ModelChoice } from '../config/providers';
import { modelTimeoutMsEnv } from '../config/termination-config';

interface ModelSwitcherOpts {
  /** 可选清单（settings providers 键展开）；空 = /model 无可切换项 */
  choices: readonly ModelChoice[];
  /** 缺省主适配器（单模型装配产物；未切换时用它——无 providers 的 env 直导出用户形态） */
  default: ModelAdapter;
  /** 缺省思考强度（与单模型装配同源 --effort/env）：各源适配器同基继承，防配了多源后 effort 缺省丢失 */
  reasoningEffort?: ReasoningEffort;
  // 缺省选择：providers 列表唯一事实源，装配方（daemon/TUI）
  // 对非空 choices 恒 switchTo(choices[0])，default 不作为选择卡可选项露出（防陷阱缺省选项）。
}

/**
 * 源条目 → 适配器 cfg 纯函数（密钥按源名解析专用槽/主槽；effort 两级：条目 reasoningEffort > 装配级
 * 全局缺省（--effort/env）；窗口进 cfg——run 级窗口解析（resolveRunWindow）随当前内芯走；
 * timeoutMs 装配级旋钮（SUNSHINEX_MODEL_TIMEOUT_MS，D26 尾巴接线：/model 切换路径与主装配链
 * buildModel/buildTierRouterFromChoices 同源吃到旋钮），未设不落字段回适配器内建 600s）。
 *  抽为导出纯函数：优先级链可钉（protected 工厂测试子类钉不了构造入参），buildAdapter 单点消费
 *  （runtime.buildTierRouterFromChoices 同以本函数构造档位适配器——单点不破）
 */
export function choiceAdapterConfig(
  choice: ModelChoice,
  defs: { reasoningEffort?: ReasoningEffort; timeoutMs?: number },
): LLMConfig {
  return {
    provider: 'openai',
    baseURL: choice.baseUrl,
    // 密钥（内联,无兼容回退）：条目 apiKey 即密钥;缺席=未配置(适配器报错) */
    apiKey: choice.apiKey ?? '',
    model: choice.model,
    ...(defs.timeoutMs !== undefined ? { timeoutMs: defs.timeoutMs } : {}),
    ...(choice.contextWindow !== undefined ? { contextWindow: choice.contextWindow } : {}),
    ...(choice.reasoningEffort !== undefined ? { reasoningEffort: choice.reasoningEffort } : defs.reasoningEffort !== undefined ? { reasoningEffort: defs.reasoningEffort } : {}),
    ...(choice.supportsImages !== undefined ? { supportsImages: choice.supportsImages } : {}),
    ...(choice.params !== undefined ? { params: choice.params } : {}),
    ...(choice.protocol !== undefined ? { protocol: choice.protocol } : {}),
    ...(choice.maxOutputTokens !== undefined ? { maxOutputTokens: choice.maxOutputTokens } : {}),
  };
}

export class ModelSwitcher implements ModelAdapter {
  private defs: ModelSwitcherOpts;
  private readonly def: ModelAdapter;
  private readonly choiceAdapters = new Map<string, ModelAdapter>();
  private selectedId?: string;
  /** G14.92 能力位声明：切换器恒具备 chat 面——内芯均为真实协议适配器（capabilities.chat 底座统一置位），未声明时
   *  isModelSummarizer 判假，memory/learned 提炼管线在 daemon 下被整体跳过（提炼从未发生） */
  readonly capabilities: { chat?: boolean } = { chat: true };

  constructor(opts: ModelSwitcherOpts) {
    this.defs = opts;
    this.def = opts.default;
    for (const c of opts.choices) this.choiceAdapters.set(c.id, this.buildAdapter(c));
  }

  /** 源条目 → wire 协议适配器（cfg 经 choiceAdapterConfig 纯函数：密钥/窗口/两级 effort/超时旋钮/协议单点；
   *  协议缺省 openai——既有配置零迁移，protocol 在场经 createModelAdapter 出对应协议内芯）。
   *  protected 工厂：测试子类可注入假内芯钉「换内芯即生效」的转发语义，生产面零额外 API。
   *  超时旋钮装配期解析（构造随各源内芯逐个 build，env 运行期不变——与 buildModel/buildTierRouterFromChoices 同口径：
   *  未设不落字段回适配器内建 600s） */
  protected buildAdapter(choice: ModelChoice): ModelAdapter {
    const timeoutMs = modelTimeoutMsEnv();
    return createModelAdapter(choiceAdapterConfig(choice, { ...this.defs, ...(timeoutMs !== undefined ? { timeoutMs } : {}) }));
  }

  /** 当前生效内芯（选择在场取对应适配器；未选/失配回缺省主适配器） */
  private get current(): ModelAdapter {
    return (this.selectedId !== undefined ? this.choiceAdapters.get(this.selectedId) : undefined) ?? this.def;
  }

  get provider(): string {
    return this.current.provider;
  }

  /** 展示标签：选择在场为 `源/模型` id（多源下同模型名可辨）；缺省态透传主适配器标签（与单模型形态一致） */
  get label(): string {
    return this.selectedId !== undefined ? this.selectedId : (this.current.label ?? this.current.provider);
  }

  /** 当前模型最大上下文 tokens（透传内芯；undefined = 回退全局链 SUNSHINEX_CONTEXT_WINDOW / 200k） */
  get contextWindow(): number | undefined {
    return this.current.contextWindow;
  }

  /** 可选清单（settings providers 展开） */
  choices(): readonly ModelChoice[] {
    return this.defs.choices;
  }

  /** 当前选择 id（undefined = 缺省主模型） */
  currentId(): string | undefined {
    return this.selectedId;
  }

  /** 指定 id 的已构建适配器（未知/空=undefined；定时任务按 job.model 起独立会话用）：
   *  只读暴露，不改全局 selectedId——定时执行不切用户当前模型。适配器本身无会话态，可安全共享。 */
  adapterFor(id: string | undefined): ModelAdapter | undefined {
    if (id === undefined || id === '') return undefined;
    return this.choiceAdapters.get(id);
  }

  /** 切换单点：undefined 回缺省主模型；未知 id 幂等 false 不动现状（恢复档遇配置漂移的防御） */
  switchTo(id: string | undefined): boolean {
    if (id === undefined) {
      this.selectedId = undefined;
      return true;
    }
    if (!this.choiceAdapters.has(id)) return false;
    this.selectedId = id;
    return true;
  }

  /** 配置热重载（原地换内芯，持有者引用不变）：按新清单重建全部源内芯——密钥/窗口/旋钮在重载时刻解析，
   *  启动后才写入的配置即刻生效。选择口径与装配期一致：现选择仍在场保留，否则切新清单首项，清单空回缺省主适配器 */
  reload(choices: readonly ModelChoice[]): void {
    this.defs = { ...this.defs, choices };
    this.choiceAdapters.clear();
    for (const c of choices) this.choiceAdapters.set(c.id, this.buildAdapter(c));
    if (this.selectedId !== undefined && this.choiceAdapters.has(this.selectedId)) return;
    this.selectedId = choices[0]?.id;
  }

  async chat(req: ChatRequest, hooks?: UsageHooks): Promise<ChatResult> {
    return this.current.chat(req, hooks);
  }

  /** 流式转发：内芯未实现流式时回落非流式 chat（消费方本就按该口径降级，此处同构） */
  async chatStream(req: ChatRequest, onDelta: (t: string) => void, hooks?: UsageHooks): Promise<ChatResult> {
    const cur = this.current;
    if (cur.chatStream) return cur.chatStream(req, onDelta, hooks);
    return cur.chat(req, hooks);
  }

  /** effort 探测缓存透传：内芯未实现/未探测回 undefined（调用方回退请求档，与直连内芯同语义） */
  resolvedEffort(requested: ReasoningEffort): ReasoningEffort | undefined {
    return this.current.resolvedEffort?.(requested);
  }

  /** 当前内芯的缺省思考强度：子智能体默认跟随主对话时继承之 */
  resolveEffort(): ReasoningEffort | undefined {
    return this.current.resolveEffort?.();
  }
}
