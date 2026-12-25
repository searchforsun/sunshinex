/** 产品语言库共享类型（spec 2026-12-25 §3.2）：消息元数据、locale 值与查询索引。 */
export type ParamType = 'string' | 'number';

export type Surface = 'label' | 'description' | 'button' | 'error' | 'notice' | 'cli' | 'tui' | 'shell';

export interface MessageConstraints {
  readonly maxLength?: number;
}

export interface MessageDefinition {
  readonly params: Readonly<Record<string, ParamType>>;
  readonly surface: Surface;
  readonly context: string;
  readonly constraints?: MessageConstraints;
  readonly needsDescription?: boolean;
  readonly plural?: boolean;
  readonly pluralParam?: string;
}

export type MessageDefinitions = Readonly<Record<string, MessageDefinition>>;

export interface MessageTextEntry {
  readonly text: string;
  readonly description?: string;
}

export interface PluralEntry {
  readonly other: string;
  readonly one?: string;
  readonly zero?: string;
  readonly two?: string;
  readonly few?: string;
  readonly many?: string;
}

export type LocaleEntry = string | MessageTextEntry | PluralEntry;

/** 已支持 locale 必须拥有全部语义 key；索引签名允许额外 key 由运行时校验报告 */
export type MessageTable<K extends string = string> = Readonly<Record<string, LocaleEntry>> & Readonly<Record<K, LocaleEntry>>;

export interface QueryIndexEntry {
  readonly key: string;
  readonly params: Readonly<Record<string, ParamType>>;
  readonly surface: Surface;
  readonly needsDescription?: boolean;
  readonly plural?: boolean;
  readonly text: Readonly<Record<string, string>>;
  readonly description: Readonly<Record<string, string>>;
}
