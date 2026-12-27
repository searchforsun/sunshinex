import type { MessageKey } from '../messages';
import type { MessageTable } from '../types';

const zh = {
  'agent.action.filterExecutors': '筛选执行器',
  'agent.action.newAgent': '新增智能体',
  'agent.action.searchAgents': '搜索智能体',
  'agent.aria.delete': '删除 {name}',
  'agent.aria.edit': '编辑 {name}',
  'agent.aria.enable': '启用 {name}',
  'agent.field.customAgents': '自定义智能体',
  'agent.field.defaultModel': '默认模型',
  'agent.field.defaultReasoningLevel': '默认推理等级',
  'agent.field.executor': '执行器',
  'agent.field.executorDefault': '默认（内置智能体）',
  'agent.field.id': '标识',
  'agent.field.instructions': '指令正文',
  'agent.field.presetAgents': '预设智能体',
  'agent.hint.bodyLoadFailed': '正文全文装载失败,已回退预览:{error}',
  'agent.hint.bodyTruncated': '原文可能超过 {cap} 字符已被预览截断——请改写完整正文后保存,或直接编辑 agents/{id}/agent.md 文件',
  'agent.hint.descriptionPlaceholder': '一句话职责，供模型选用该智能体',
  'agent.hint.executorDefault': '在本 harness 内以下方模型运行',
  'agent.hint.idFormat': 'id 须匹配 /^[A-Za-z0-9][A-Za-z0-9_-]*$/(用作目录名)',
  'agent.hint.instructionsPlaceholder': '角色、职责与工作方式',
  'agent.hint.nameRequired': 'name 必填(frontmatter 首键)',
  'agent.hint.switchToGlobalToEdit': '切到全局作用域可编辑',
  'agent.scope.global': '全局',
  'agent.scope.project': '项目',
  'agent.status.loading': '加载智能体清单…',
  'agent.status.noCustom': '无自定义智能体。',
  'agent.status.noPresetMatch': '无匹配的预设智能体。',
  'agent.status.shadowedByProject': '被项目遮蔽',
  'approval.action.allow': '允许',
  'approval.action.alwaysAllow': '始终允许',
  'approval.action.approve': '批准',
  'approval.action.ask': '询问',
  'approval.action.deny': '拒绝',
  'approval.status.pendingApproval': '待审批',
  'approval.status.pendingConfirmation': '待确认',
  'cli.error.invalidFlag': '非法的 flag 取值：{keys}。使用 sunshinex help 查看使用方法',
  'cli.usage.text': `SunshineX CLI
  sunshinex                               当前工作区启动交互式会话终端（缺省形态）
  sunshinex [dir]                         指定目录启动（路径形态参数：/abs、./x、../x、a/b；或 --workdir=<目录>）
  sunshinex help                          显示用法（--help / -h 同义）
  sunshinex selfcheck                     骨架自检（感知/工具/安全/上下文/Loop/Graph 就绪）
  sunshinex run <dir> --goal="..."        在目录上运行标准验收修正环（非 done 退出码 1）
  sunshinex pipeline <dir> --goal="..." [--yes]
                                          五节点流水线 gate 审批（--yes 跳过交互直接批准）
  sunshinex serve [目录] [--port=N] [--token=T]
                                          GUI daemon（HTTP 控制面 + WS 事件流）
  sunshinex skills list [--scope=all|project|global] [--json]
                                          沿来源链列出技能（project/user/learned/plugin 分组，含遮蔽标注）
  sunshinex skills install <git-url | owner/repo | 本地目录> [--as <插件 id>] [--force] [--json]
                                          把技能安装到全局技能根（~/.sunshinex/skills）；--as 整目录作为插件安装（落 ~/.sunshinex/plugins/<插件 id>/）
  sunshinex skills remove <插件 id> [--json]
                                          卸载已安装的技能插件
  sunshinex kb-index [目录]               构建知识库索引（对目录内 md/txt 走计费 embedding；kb_search 检索源）
  sunshinex plugins list [--root <绝对路径>] [--json] | validate <目录> [--json] | install <目录> [--as <id>] [--force] [--json] | enable|disable <id> [--scope=global|project] [--json]
                                          列出已装载插件 / 校验或安装插件目录 / 切换插件启用态（schema 错误退出码 1）
  sunshinex agents list|add|remove|enable|disable [--scope=global|project] [--root <目录>] [--json]
                                          管理子智能体目录（add <id> --name=<名称> [--description=<描述>] [--memory] [--isolation=worktree] [--executor=external:<agent-id>] [--model=<模型>] [--effort=<强度>] [--enabled|--disabled] [--body-file=<路径>] | --spec-file=<绝对路径>）
  sunshinex settings get <键> | set <键> <值> [--scope=global|project]
                                          读写语义设置键（未知键报错并退出码 1）
  sunshinex prompts list [--scope=all|global|project] [--root <目录>] [--json]
  sunshinex prompts get <槽位> | set <槽位> (--content-file=<路径> | --spec-file=<绝对路径>) [--mode=append|replace] | delete <槽位> [--scope=global|project] [--root <目录>] [--json]
                                          管理提示词策略槽位覆盖档（七槽固定；delete 恢复内置默认）
  sunshinex rules get [--json] | set (--file=<路径> | --spec-file=<绝对路径>) [--json]
                                          读写全局 AGENTS.md 规范文件
  sunshinex teams list|add|remove|enable|disable [--scope=global|project] [--root <目录>] [--json]
                                          管理智能体团队目录（缺省 scope 为 global；add <id> --name=<名称> [--description=<描述>] [--version=<版本>] [--members=a,b] [--lead=<id>] [--body-file=<路径>] | --spec-file=<绝对路径>）
  sunshinex voice-models list|add|update|remove|enable|disable|test [--scope=global|project] [--root <目录>] [--json]
                                          管理语音模型（缺省 scope 为 global；add|update <名称> --base-url=<地址> --model=<模型> [--mode=stream|batch] [--api-key=<密钥>] [--params-file=<JSON 路径>] [--enabled] | --spec-file=<绝对路径>；test 探测兼容性）
  sunshinex external-agents list|add|update|remove|enable|disable|test [--json]
                                          管理外置编程智能体（仅全局；add|update <id> --preset=<预置> | --command=<命令> [--arg=<参数>] [--env=K=V] [--dialect=<方言>] [--approval=ask|deny|allow] [--probe-arg=<参数>] | --spec-file=<绝对路径>；test 探测安装态）
  sunshinex paths [--json]                输出配置/暂存/技能/插件目录与 daemon 发现状态
  sunshinex i18n [--keys=<键,键,...>] [--labels=<en,en,...>] [--json]
                                          按当前界面语言查询文本与说明（--keys 查语义词库；--labels 为旧界面标签兼容查询）
  sunshinex expose status [--json] | config（--host=<域名> --token=<token|整条安装命令> | --clear）[--json] | enable [--start] [--json] | disable [--json] | start [--json] | stop [--json] | refresh [--json]
                                          经运行中 daemon 管理远程访问隧道（输出永不回显 token）
  sunshinex mcp list|add|remove|enable|disable|test|approve|deny [--scope=global|project] [--root <目录>] [--json]
                                          管理 MCP server 目录（add <名称> --command=<命令> [--arg=a] [--env=K=V] [--disabled-tool=<工具>] | --url=<地址> [--header=K:V] [--disabled-tool=<工具>] | --spec-file=<绝对路径>；项目 .sunshinex/mcp.json 或全局 ~/.sunshinex/mcp.json）
  sunshinex providers list|add|set|remove|key|test|model ... [--scope=global|project] [--root <目录>] [--json]
                                          管理模型提供方（add <名称> --base-url=<地址> --models=m1,m2,... [--api-key=<密钥>] [--context-window=<n>] [--reasoning-effort=<强度>] [--supports-images] | --spec-file=<绝对路径> [--consume-spec]；set <名称> 增量更新；model add <源> <模型> [--display-name=<名称>] [--context-window=<n>] [--max-output-tokens=<n>] [--supports-images] [--supports-video] [--reasoning-effort=<强度>] [--tier=small|medium|large] [--params-file=<JSON 路径>]；model remove|move <源> <模型> [--direction=up|down]；model test <源> <模型> [--json]；key <名称> 隐藏输入；test <名称> 探测 <baseUrl>/models 连通；list --json 输出 {providers, choices}）
  sunshinex channels list [--json] | add --platform=feishu|telegram [--name=<名称>] [--secret=<密钥>] [--app-id=<应用 ID>] [--root=auto|<目录>] [--mode=read-only|acceptEdits|full-access] [--model=<模型>] [--effort=<强度>] [--allow=first-user|list|all] [--allow-user-id=<用户>]... [--allow-chat-id=<会话>]... [--session-kind=sunx] [--charter-file=<路径>] [--commands=<逗号清单>] | --spec-file=<绝对路径> [--consume-spec] [--json]
  sunshinex channels update <id>（通道旗标 | --spec-file=<绝对路径>）[--json] | remove <id> [--json] | test <id> [--json] | permissions <id> [--json]
  sunshinex channels quick-create begin [--spec-file=<绝对路径>] [--json] | finish <deviceCode> [--spec-file=<绝对路径> | 通道旗标] [--timeout=<秒>] [--interval=<秒>] [--json]
                                          经运行中 daemon 管理通道（身份查重；quick-create 走飞书 Device Flow 扫码创建）
  sunshinex sunx list [--json] | create --name=<名称> [--root=default|<绝对路径>|ssh://...] [--group=<id|名称>] [--charter-file=<路径>] [--model=<模型>] [--effort=<强度>] [--mode=read-only|acceptEdits|full-access] [--json] | show <id|标题> [--json] | update <id|标题> [--name=<名称>] [--group=<id|名称>] [--charter-file=<路径>] [--model=<模型|default>] [--effort=<强度|default>] [--mode=read-only|acceptEdits|full-access] [--json] | groups list|create <名称>|rename <id> <名称> [--json] | templates list [--json]
                                          经运行中 daemon 管理 Sunx 会话、群组与品性模板（show/update 读取与修改既有 Sunx；工作目录创建后不可改）
  sunshinex projects list [--json] | add（--path=<绝对路径> | --remote-host=<主机 id> --path=<绝对路径>）[--name=<显示名>] [--json] | rename <slug> --name=<显示名> [--json] | refs <slug> [--json] | delete <slug> [--json]
                                          经运行中 daemon 管理项目工作区（add 注册本地或远程目录；rename 改显示名；refs 查阻断引用；delete 注销并清应用数据，源文件夹不触碰）
  sunshinex remote-hosts list [--json] | add --host=<主机> [--username=<用户>] [--name=<名称>] [--port=<端口>] --auth=agent|key|password [--key-path=<路径>] [--key-passphrase=<口令>] [--password=<密码>] [--test] [--json] | update <id>（主机旗标）[--test] [--json] | remove <id> [--json] | test <id> [--json]
                                          经运行中 daemon 管理远程 SSH 主机（凭据永不上屏）
  flags：
  --mode=read-only|acceptEdits|full-access
                                          权限模式（缺省 acceptEdits）
  --manual / --mode=acceptEdits           serve，预选会话走 acceptEdits 权限模式（审批/问询经 GUI 挂起回执）
  --language={languages}                        界面语言（缺省 en）
  --version                               打印 CLI 版本并退出
  --model=openai|scripted|stub            模型后端（缺省 openai）
  --tier=small|medium|large               模型档位（用户级，会话内恒定）
  --effort=none|minimal|low|medium|high|xhigh|max
                                          思考强度（请求级参数）
  --continue                              TUI 直接续接最近会话
  --resume                                TUI 弹会话选择卡恢复
  --worktree[=<name>]                     TUI 或 run，在隔离 git worktree 中启动
  --workdir=<dir>                         工作区目录
  --add-dir=<dir>                         扩展信任目录（可重复）
  无法识别的裸词报错不启动；使用 sunshinex help 查看使用方法`,
  'common.action.add': '添加',
  'common.action.back': '返回',
  'common.action.cancel': '取消',
  'common.action.clear': '清除',
  'common.action.close': '关闭',
  'common.action.configure': '配置',
  'common.action.copy': '复制',
  'common.action.create': '创建',
  'common.action.delete': '删除',
  'common.action.disable': '停用',
  'common.action.done': '完成',
  'common.action.edit': '编辑',
  'common.action.enable': '启用',
  'common.action.filter': '筛选',
  'common.action.hide': '隐藏',
  'common.action.new': '新建',
  'common.action.next': '下一步',
  'common.action.open': '打开',
  'common.action.refresh': '刷新',
  'common.action.reload': '重新读取',
  'common.action.remove': '移除',
  'common.action.reset': '重置',
  'common.action.restoreDefault': '恢复默认',
  'common.action.retry': '重试',
  'common.action.save': '保存',
  'common.action.search': '搜索',
  'common.action.show': '显示',
  'common.action.test': '测试',
  'common.action.testConnection': '测试连接',
  'common.action.uninstall': '卸载',
  'common.field.all': '全部',
  'common.field.description': '描述',
  'common.field.group': '群组',
  'common.field.key': '密钥',
  'common.field.members': '成员',
  'common.field.mode': '模式',
  'common.field.model': '模型',
  'common.field.name': '名称',
  'common.field.none': '无',
  'common.field.source': '来源',
  'common.field.status': '状态',
  'common.field.type': '类型',
  'common.field.value': '值',
  'common.field.version': '版本',
  'common.status.default': '默认',
  'common.status.disabled': '已停用',
  'common.status.enabled': '已启用',
  'common.status.idle': '空闲',
  'common.status.loading': '加载中…',
  'common.status.noDataYet': '暂无数据',
  'common.status.noMatches': '无匹配结果',
  'common.status.optional': '可选',
  'common.status.queued': '排队',
  'common.status.running': '运行中',
  'common.status.saved': '已保存',
  'error.channel.duplicate': '已有名为「{name}」的通道。请编辑已有通道，或换一个名称。',
  'error.context.overflow': '上下文超出端点上限——压缩后重试一次',
  'notice.approval.resolvedAllow': '审批 {pid} 已裁决：允许',
  'notice.approval.resolvedAlways': '审批 {pid} 已裁决：总是允许',
  'notice.approval.resolvedDeny': '审批 {pid} 已裁决：拒绝',
  'notice.archive.archiveFirst': '先归档（/archive）再删除',
  'notice.archive.deleteDone': '已删除',
  'notice.archive.deleteNone': '暂无可删除的会话档',
  'notice.archive.done': '已归档',
  'notice.archive.none': '暂无可归档的会话档',
  'notice.archive.notArchived': '该会话未在归档中',
  'notice.archive.unarchiveNone': '暂无可撤销归档的会话档',
  'notice.archive.unarchived': '已撤销归档',
  'notice.ask.answered': '问询 {pid} 已作答',
  'notice.chat.cleared': {
    other: '已清理 {count} 条排队消息',
  },
  'notice.compact.activity': '压缩中',
  'notice.compact.compressed': '已压缩：{count} 个摘要块重注入（水位 {before} → {after} tokens）',
  'notice.compact.done': '上下文已压缩（水位 {before} → {after} tokens）',
  'notice.compact.failed': '上下文压缩失败：{text}',
  'notice.compact.interrupted': '上下文压缩已中断',
  'notice.compact.running': '上下文压缩中',
  'notice.group.cleared': '已清理 {count} 条排队消息',
  'notice.group.paused': '已暂停执行',
  'notice.group.resumed': '已恢复排队',
  'notice.memory.capacity': '[memory] 已保存：{slugs}——记忆索引接近上限：{lines}/{maxLines} 行，{bytes}/{maxBytes} 字节——请合并条目或将细节移入记录正文',
  'notice.memory.consolidated': '记忆整理完成',
  'notice.memory.consolidateNeedsModel': '整理需要真实模型（当前通道为 stub/scripted）',
  'notice.memory.consolidationNotApplied': '[memory] 整理未应用（{reason}）；记忆库未变更——将在下次任务收口或 /memory gc 时重试',
  'notice.memory.list': '持久记忆（{count} 条）：\n{list}',
  'notice.memory.none': '暂无记忆',
  'notice.memory.noneConsolidate': '暂无记忆——没有可整理的内容',
  'notice.memory.noneRemove': '暂无记忆——没有可删除的内容',
  'notice.memory.removalFailed': '删除失败',
  'notice.memory.removed': '已删除记忆：{slug}',
  'notice.memory.removeUsage': '用法：/memory-rm <名称或序号>。持久记忆：\n{list}',
  'notice.memory.retracted': '[memory] 已撤回：{slugs}',
  'notice.memory.saved': '[memory] 已保存：{slugs}',
  'notice.memory.sessionOff': '本会话持久记忆已关闭',
  'notice.memory.sessionOn': '本会话持久记忆已开启',
  'notice.memory.topicPagesNotUpdated': '[memory] 主题页未更新（{error}）；记录已提交——下次整理时重建',
  'notice.memory.unknown': '没有这条记忆：{name}',
  'notice.memory.updated': '[memory] 已更新：{slugs}',
  'notice.model.switched': '模型从 {from} 切换至 {to}',
  'notice.plan.already': '已处于计划模式',
  'notice.plan.approvedFullAccess': '计划已批准——以完全访问实施；用 todo_write 保持进度',
  'notice.plan.approvedWorkspaceEdits': '计划已批准——以工作区编辑实施；用 todo_write 保持进度',
  'notice.plan.busy': '会话忙——空闲后再退出计划模式',
  'notice.plan.discarded': '计划已弃——继续当前任务；除非用户要求，不要重新提交',
  'notice.plan.interrupted': '规划已中断',
  'notice.plan.left': '已退出计划模式',
  'notice.plan.modeOn': '已进入计划模式：提交将先规划再确认实施',
  'notice.plan.not': '当前不在计划模式',
  'notice.plan.queued': '已入队：当前任务收口后将先规划',
  'notice.plan.replan': '请求重新计划——按此反馈修订计划后再次调用 exit_plan：{feedback}',
  'notice.remote.autoInstalling': '自动安装 Node.js {version}',
  'notice.remote.checking': '检测远程环境',
  'notice.remote.connecting': '建立 SSH 连接与认证',
  'notice.remote.deploying': '部署远程 server',
  'notice.remote.downloading': '下载 Node.js {version} {asset} 发行包',
  'notice.remote.nodeInstalled': 'Node.js {version} 安装完成',
  'notice.remote.probeComplete': '环境探测完成,node {version}',
  'notice.remote.ready': '远程环境就绪',
  'notice.remote.serverReady': '远程 server 已就绪,版本一致',
  'notice.remote.uploading': '上传到远程机',
  'notice.rewind.files': '文件已回退(恢复 {restored}、删除 {removed}、跳过 {skipped})',
  'notice.session.interrupted': '{command} 已中断',
  'notice.skills.learnedNone': '本工作区没有学习技能 "{id}"',
  'notice.skills.learnedOrUpdated': '[skills] 已沉淀：{id}',
  'notice.skills.learnedRemoved': '已删除学习技能：{id}',
  'notice.skills.learnedUsage': '用法：{usage}——删除本工作区的一个学习技能',
  'notice.skills.updated': '[skills] 已更新：{id}',
  'notice.status.sessionGeneric': '会话 {id} · {status} · 模型 {model} · 权限 {mode}',
  'notice.status.sessionIdle': '会话 {id} · 空闲 · 模型 {model} · 权限 {mode}',
  'notice.status.sessionRunning': '会话 {id} · 运行中 · 模型 {model} · 权限 {mode}',
  'notice.task.questionCancelled': '[{label}] 提问已随任务停止取消（task {taskId}）',
  'notice.wake.autoWakeLimit': '连续唤醒已达上限（期间无用户消息）',
  'notice.wake.recoveryBusy': '恢复轮跳过：会话忙',
  'settings.agent.crossSessionMemory': {
    text: '跨会话记忆',
    description: '让这个智能体跨会话保留自己的记忆。',
  },
  'settings.agent.isolatedWorkspace': {
    text: '独立工作区',
    description: '在单独的 Git 工作树中运行。',
  },
  'settings.effort.high': '高',
  'settings.effort.low': '低',
  'settings.effort.max': '最高',
  'settings.effort.medium': '中',
  'settings.effort.minimal': '最低',
  'settings.effort.none': '不开启',
  'settings.effort.xhigh': '超高',
  'settings.field.defaultModel': '默认模型',
  'settings.field.reasoningEffort': '思考强度',
  'settings.key.agentTeams': { text: '智能体团队', description: '关闭后隐藏智能体团队页签且不注入团队工具' },
  'settings.key.archiveRetentionDays': { text: '归档保留天数', description: '归档超过该天数的会话每日自动清理。0 表示永不清理' },
  'settings.key.autoMemory': { text: '记忆管线', description: '持久记忆管线' },
  'settings.key.baseUrl': { text: 'API 地址', description: 'OpenAI 兼容 API 地址' },
  'settings.key.channelsDir': { text: '通道数据目录', description: '通道持久化容器目录' },
  'settings.key.compactionThreshold': { text: '上下文压缩阈值', description: '上下文占用达到该百分比时自动压缩，可设 10 到 95' },
  'settings.key.contextWindow': { text: '上下文窗口', description: '模型上下文窗口，单位为 tokens' },
  'settings.key.embeddingBaseUrl': { text: 'Embedding API 地址', description: 'Embedding API 地址。留空回退主模型端点' },
  'settings.key.embeddingModel': { text: 'Embedding 模型', description: 'Embedding 模型 id。留空回退主模型' },
  'settings.key.globalAgents': { text: '全局 AGENTS.md', description: '全局 AGENTS.md 所在目录' },
  'settings.key.isolation': { text: '隔离后端', description: '隔离后端' },
  'settings.key.kbBackend': { text: '向量后端', description: '知识库向量后端' },
  'settings.key.kbDataDir': { text: '知识库数据目录', description: '知识库数据目录' },
  'settings.key.language': { text: '语言', description: '界面语言' },
  'settings.key.learnedSkillLimit': { text: '技能容量', description: '学习技能容量上限' },
  'settings.key.learnedSkills': { text: '技能沉淀', description: '学习技能沉淀管线' },
  'settings.key.maxGraphNodes': { text: '链路节点数', description: '全链路最大节点步数' },
  'settings.key.maxLoopIterations': { text: '修正环轮数', description: '验收修正环最大轮数' },
  'settings.key.maxSteps': { text: '最大步数', description: '单 run 最大 reactor 步数' },
  'settings.key.maxTokens': { text: '单请求上限', description: '单请求 token 硬顶。0 表示不限制' },
  'settings.key.maxWakeChain': { text: '自动唤醒上限', description: '两次用户消息之间连续自动唤醒的上限' },
  'settings.key.memoryIdleKickMs': { text: '记忆空闲触发', description: '记忆管线空闲触发间隔，单位为毫秒' },
  'settings.key.model': { text: '默认模型', description: '缺省模型 id' },
  'settings.key.modelLarge': { text: 'large 档模型', description: 'large 档绑定模型' },
  'settings.key.modelMedium': { text: 'medium 档模型', description: 'medium 档绑定模型' },
  'settings.key.modelSmall': { text: 'small 档模型', description: 'small 档绑定模型' },
  'settings.key.networkPolicy': { text: '网络策略', description: '开启后子进程出站经本地过滤代理，仅放行回环与放行域名清单中的主机。关闭即直连' },
  'settings.key.projectsDir': { text: '项目目录', description: '工作区注册表根目录' },
  'settings.key.readFence': { text: '读审批围栏', description: '读审批围栏模式' },
  'settings.key.reasoningEffort': { text: '思考强度', description: '请求思考强度' },
  'settings.key.sandbox': { text: '命令沙箱', description: '命令沙箱策略' },
  'settings.key.shell': { text: 'Shell', description: '命令执行所用 shell' },
  'settings.key.stepDigestItemChars': { text: '摘要单条预算', description: '摘要:单条字符预算' },
  'settings.key.stepDigestMaxSteps': { text: '摘要归纳步数', description: '摘要:最大归纳步数' },
  'settings.key.stepDigestTotalChars': { text: '摘要总预算', description: '摘要:总字符预算' },
  'settings.key.subagentModel': { text: '子智能体模型', description: '子智能体使用的模型与思考强度。留空跟随主对话' },
  'settings.key.subagentReasoningEffort': { text: '子智能体思考强度', description: '子智能体思考强度' },
  'settings.key.subagentTokenCap': { text: '子智能体上限', description: '子智能体 token 上限。0 表示不限制' },
  'settings.key.sunxDir': { text: 'Sunx 数据目录', description: 'Sunx 持久化容器目录' },
  'settings.key.teamTokenCap': { text: '团队上限', description: '团队注册表 token 上限。0 表示不限制' },
  'settings.key.terminalDock': { text: '终端', description: '主对话输入框下方的内嵌终端下栏' },
  'settings.key.tier': { text: '模型档位', description: '缺省模型档位' },
  'settings.key.toolOutputLimit': { text: '工具输出上限', description: '单次工具结果的字符上限。超出时截断为预览长度，并将全文保存到磁盘' },
  'settings.key.toolOutputPreview': { text: '截断预览长度', description: '工具结果超限时保留在上下文中的开头字符数。不得超过上方上限' },
  'settings.key.userSkillsDir': { text: '用户技能目录', description: '全局用户技能目录' },
  'settings.key.websearchEndpoint': { text: '搜索端点', description: '网页搜索端点。留空使用提供方内置端点' },
  'settings.key.websearchProvider': { text: '搜索提供方', description: '网页搜索提供方' },
  'settings.level.large': '大',
  'settings.level.medium': '中',
  'settings.level.small': '小',
  'settings.nav.agents': '智能体',
  'settings.nav.external-agents': '外置智能体',
  'settings.nav.general': '通用',
  'settings.nav.global-rules': '全局规范',
  'settings.nav.kb': '知识库与搜索',
  'settings.nav.limits': '上下文与限额',
  'settings.nav.mcp': 'MCP',
  'settings.nav.memory': '记忆',
  'settings.nav.paths': '路径与执行环境',
  'settings.nav.permissions': '权限',
  'settings.nav.plugins': '插件',
  'settings.nav.prompts': '提示词策略',
  'settings.nav.providers': '模型与提供方',
  'settings.nav.raw': '高级',
  'settings.nav.remote': '远程主机',
  'settings.nav.section.agents': '智能体',
  'settings.nav.section.basics': '基础',
  'settings.nav.section.context-memory': '上下文与记忆',
  'settings.nav.section.execution-extensions': '执行与扩展',
  'settings.nav.section.system': '系统',
  'settings.nav.shortcuts': '快捷键',
  'settings.nav.skills': '技能',
  'settings.nav.storage': '存储',
  'settings.nav.teams': '智能体团队',
  'settings.nav.voice': '语音输入',
  'settings.pane.general': '通用',
  'settings.pane.kb': '知识库与搜索',
  'settings.pane.limits': '上下文与限额',
  'settings.pane.memory': '记忆',
  'settings.pane.paths': '路径与执行环境',
  'settings.pane.providers': '模型与提供方',
  'settings.permission.acceptEdits': '接受编辑',
  'settings.permission.fullAccess': '完全访问',
  'settings.permission.mode': '权限模式',
  'settings.permission.readOnly': '只读',
  'shell.dialog.daemonStartFailed': 'daemon 启动失败: {message}',
  'shell.session.untitled': '新会话',
  'shell.tray.clearCache': '清理缓存',
  'shell.tray.newChat': '新对话',
  'shell.tray.quit': '退出',
  'shell.tray.settings': '设置',
  'shell.tray.shortcuts': '快捷键',
  'shell.tray.show': '打开 Sunshinex',
  'sunx.field.charter': {
    text: '品性',
    description: '这个 Sunx 的品性与规则。',
  },
  'team.field.charter': {
    text: '团队章程',
    description: '这个团队的目标、流程与交接规则。',
  },
  'tui.status.ledger': '账本：{runs} runs / {tokens} tokens；消息 {messages} 条；待办 {todos} 项',
} satisfies MessageTable<MessageKey>;

export default zh;
