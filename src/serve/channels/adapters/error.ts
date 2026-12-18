/** 通道适配器可分类错误叶（D111 + Q 环解：自 adapters/types 抽出，消除 adapters/types↔feishu 值环；
 *  adapters/types 原路径再导出保消费面零改动）。 */
export class ChannelAdapterError extends Error {
  constructor(message: string, readonly code: 'ident-invalid' | 'connect-failed') {
    super(message);
    this.name = 'ChannelAdapterError';
  }
}
