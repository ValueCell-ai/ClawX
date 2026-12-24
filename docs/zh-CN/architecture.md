# ClawX 系统架构

ClawX 的 React 渲染进程通过 `host-api` 和 `api-client` 访问本机能力。Electron 主进程负责协议选择、进程生命周期和系统集成。OpenClaw Gateway 单独运行，提供会话目录、模型、技能和消息应用等服务。

[进程与调用路径](#进程与调用路径) · [配置交付](#配置交付) · [对话与重连](#对话与重连) · [文件活动](#acp-文件活动语义) · [模型兼容性](#模型兼容性) · [电脑操作](#电脑操作) · [迁移与兼容性](#迁移与兼容性) · [启动与退出](#启动与退出) · [存活恢复](#gateway-存活恢复)

## 进程与调用路径

```mermaid
flowchart TD
    UI["React 渲染进程"] <-->|类型化 IPC| Main["Electron 主进程"]
    Main <-->|对话 · stdio| ACP["openclaw acp 子进程"]
    Main <-->|管理 · WebSocket| Gateway["OpenClaw Gateway"]
    ACP <-->|WebSocket| Gateway
```

- **渲染进程**用 React 和 Zustand 管理界面状态，按原文展示用户消息，用 Markdown 渲染助手回复。所有后端请求通过统一客户端发出，页面不直连 Gateway 或本地 HTTP 服务。
- **主进程**通过 `host:invoke` 分发请求，提供设置、文件、会话、模型服务和诊断能力。主进程扩展通过类型化 IPC 注册表接入。主进程也负责窗口、托盘、通知、系统安全存储和自动更新。
- **对话**由主进程通过标准输入输出连接 ACP 子进程。ACP 子进程维护自己与 Gateway 的连接，处理消息、历史回放和工具事件。
- **管理操作**由主进程的 Gateway Manager 直接与 Gateway 通信，负责服务监控、超时和重连。Gateway 负责智能体运行、模型调用、技能和插件执行，以及消息应用接入。

## 配置交付

主进程统一协调模型服务、助手、账号绑定、技能和插件等配置写入。具体的冲突检测、配置脱敏值还原与连接断开后的提交确认见[配置交付协议](../../harness/reference/openclaw-config-delivery.md)。

- Gateway 运行时，以 `config.get` 返回的运行时配置和哈希为基线，通过 `config.set` 提交。基线哈希变化或出现文件标识冲突且已确认回滚时，重新读取并重试一次。并发读取共享进行中的请求。
- Gateway 停止或仍在启动时，在共享配置锁下修改解析后的 JSON5 文件，不会为此启动服务。普通配置保存后由 OpenClaw 决定如何应用变更。凭据写入后用 `secrets.reload` 热更新，代理等启动环境的变更需要重启。
- 删除助手走单独的协调流程。服务在线时校验助手列表并调用 `agents.delete`，成功后再清理 ClawX 管理的状态和目录。在线删除失败时不改写配置绕过检查。服务已停止时支持离线删除，保留外部和共享目录。
- 启动同步会在助手和 Gateway 两层禁用 `web_search`（包括 Kimi 搜索）、`gateway`、`nodes`、`create_goal`、`get_goal`、`update_goal`，保留原有禁用项。受管浏览器自动化、`web_fetch`、消息、会话编排、助手发现和应用自身的 RPC 不受这项策略影响。
- 默认关闭记忆梦境功能。心跳继续运行，心跳和系统管理的梦境作业不出现在用户定时任务列表中。

### 技能来源与输入

本地技能按来源扫描，同名条目优先使用工作空间的 `skills/`，再依次查找项目的 `.agents/skills/`、用户的 `~/.agents/skills/`、OpenClaw 托管目录和运行时自带目录。启用状态可离线写入配置。扩展可提供技能市场。

社区版在构建和启动时仅保留 OpenClaw 自带技能中的 `skill-creator`，并清理已移除项的旧配置。ClawX 预装的 `pdf`、`xlsx`、`docx` 和 `pptx` 独立部署到托管目录（默认 `~/.openclaw/skills`），首次安装默认启用。

对话和定时任务共用 Lexical 编辑器，技能标记支持整项删除、撤销、重做及复制粘贴。向 OpenClaw 发送时序列化为纯文本。首页快捷入口会短暂缓存可用技能，技能变更后刷新。

## 对话与重连

主进程通过私有进程环境把应用管理的 Gateway 令牌传给 ACP 子进程。运行时重载配置后，ACP 仍能认证并回放历史。恢复期间，渲染进程通过类型化事件持续更新同一条会话时间线。

如果 Gateway 重启打断了已接收的主会话请求，ClawX 随附的 OpenClaw 会发起一次恢复执行，并在对话和助手事件中保留上一次执行的 ID。ACP 沿着这些 ID 将待处理的请求接到新的执行上，重置流式游标并重新订阅工具事件。

如果回复已经写入存储，重启却导致完成通知丢失，ACP 会用当前执行 ID 和会话键调用 `agent.wait`。Gateway 只在持久化记录确认该执行拥有对应生命周期时返回完成状态。

| 阶段 | 等待与恢复 |
| --- | --- |
| 已发送的请求遇到 Gateway 重启 | 已确认接收的请求使用主进程计算的 8 分钟恢复预算。未确认接收的请求保留 5 秒断线期限。重连失败不重置计时，目录暂时缺项时保留活动会话 |
| 重启后发送新消息 | 等待 ACP 自己的连接完成认证并恢复订阅，默认最多 60 秒。取消或切换后终止等待，已取消的消息不会补发。错误信息保留脱敏原因和协议错误码 |
| 侧栏状态核对 | 先处理实时事件。仍有会话处于运行中或状态未知但曾观测到运行时，每 10 秒统一核对一次目录。所有会话空闲或服务不可用时停止，查询失败不会把任务标成完成 |

助手派出的子智能体由 ACP `session/list` 确认父子关系和标题，Gateway 目录提供可见性和运行状态。子会话在父对话中只读查看。侧栏置顶使用主进程保存的稳定会话键，目录短暂缺项不清理置顶。自动标题会过滤工作目录前缀，只有与会话 ID 相符的 UUID 加日期占位标题才会回退到首条用户消息。

实现细节见 [ACP 对话](../../harness/reference/acp-chat.md)、[工作空间与导航](../../harness/reference/chat-workspace-and-navigation.md)和[侧栏状态](../../harness/reference/sidebar-session-attention.md)。

### ACP 语义权威

对于 ACP 能够提供的每一种 Chat 语义和上下文，ACP 都是优先的语义权威。这包括适用时的 session identity 与路由、工作空间和执行 `cwd`、prompt 与 timeline 状态，以及标准 resource 或附件语义。ACP 提供值或事件时，Main 和 Renderer 必须使用 ACP 的结果，不得用 Gateway 快照、transcript 推断、本地配置或另一套并行投影替代。

只有在上游 ACP 没有对应能力时，才允许绕过 ACP。此类兼容性路径必须保持狭窄、有界，并绑定 session 和 generation；同时必须在相关 Harness reference 或 rule 中记录其原因、事实来源、限制、协调行为和移除条件，不得悄悄演变为竞争性的权威来源。

补丁后的 OpenClaw 会在提交给 Provider 前执行 prompt 压力恢复。当聚合工具结果文本超过扣除预留后的 prompt 预算时，它会根据实测溢出量和安全缓冲推导一个截断目标，并在 mid-turn、pre-prompt 和 post-compaction 恢复中复用该目标。系统会优先缩减较早的工具输出，同时保留每组工具调用/结果配对以及最新结果的有界表示。压缩返回“没有真实会话消息”时，不会丢弃已经实测到的 transcript 或渲染后 prompt 压力。结构化压缩失败事件会将触发来源与可选的稳定原因码分开，并在 ACP 记录前把纯文本原因裁剪到 500 个字符。

### ACP 历史权威与有界 transcript 补充

ACP `session/load` 回放是 Chat 历史的首要事实来源。ClawX 不会持久化第二套 ACP ledger、精简 timeline、回放缓存或重建的工具历史。当 OpenClaw 的结构化 ACP event ledger 不可用时，其 ACP adapter 会按 transcript 顺序把持久化的 `toolCall` 和 `toolResult` 记录重建为原生工具更新，并保留 text-tool-text 边界；ClawX 本身不会推断这些记录。OpenClaw 的部分能力目前还没有完全对应的 ACP 实现；例如，assistant 媒体可能不会出现在 ACP 中，Gateway 处理也可能从可见的实时回复中移除 assistant `MEDIA:` 指令。因此，ClawX 只保留有界、带标记、仅存于内存的兼容性补充路径：

OpenClaw 适配器会补入离线期间完成的最新消息并去重。历史回放过滤内部续接指令、后台命令通知和定时任务控制提示，保留工具调用前后的多段回复，避免重复追加整轮汇总。手动、自动或从外部触发的上下文压缩在当前对话中共享进度和结束标记，历史标记以回放范围为界，不展示压缩摘要。详见[内部控制消息过滤](../../harness/reference/acp-internal-control-replay.md)。

#### 已结算回合的 replay hydration

ACP prompt 运行期间，`session/update` 通知会继续即时更新可见 timeline。Renderer 会等待类型化的 `session/prompt` 调用完成，并且只在其成功返回后，立即对同一 session 发起一次 `session/load`；两个操作之间没有固定 sleep。只有 session、generation、workspace 和 Renderer load request 仍然有效时，才会开始 hydration。Main 会在共享 ACP connection 上串行执行 load，分配下一代路由 generation，在上游 `session/load` 完成前收集其 replay notifications，并随 load 结果一起返回原始 batch。

该 load 进行期间，Renderer 会保留已经结算的 live timeline，不会暴露空白 loading 状态；IPC 结果交接窗口中提前到达的新 generation events 也会被缓冲。成功且非空的 batch 会先按返回的 session 和 generation 过滤，再从空 ACP timeline 开始通过普通 reducer 归约，最后把完整 timeline 与 generation 在一次状态提交中原子替换。Pending attachments 会按新 generation 重新解析，live turn timing 会映射到 replay 中的 user-message identity，replay 图片证据也会接管旧 generation 中尚未完成的投影。失败、抛错、过期或已被 supersede 的 hydration 不会替换 live 内容。成功但为空或标记为 resumed-active-prompt 的结果会保留可见 items，但仍采用 Main 已经提交的 generation，避免后续 events 因 generation 不匹配而被丢弃。

`session/prompt` 成功完成就是此流程的因果结算屏障。无条件延迟只会增加回复结算耗时、让 sending 状态维持更久，并扩大 navigation 或其它 load 使本次 hydration 过期的窗口，却不能证明上游持久化已经完成。如果未来确认某个上游实现在 replay 可用前就返回 prompt success，正确的补救应是在相同 identity guards 下，针对空 replay 或缺失当前回合做有界、条件式重试，而不是加入固定延迟。下文的 1500 ms 重试只属于有界 transcript 兼容补充，不是 ACP replay hydration 的一部分。

- 只有在同一 session 中存在已确认的 `image_generate` 上下文，且完成证据可信或来自获准 transcript 证据时，才可以恢复异步图像生成结果。
- 普通附件可以从持久化的 assistant `__openclaw.media` 规范事实或明确的行首 assistant `MEDIA:` 指令中恢复。这只恢复附件引用和声明的元数据，不恢复周围的 assistant 消息。
- 由于 ACP 回放不提供原始事件时间戳，Main 可以从有界的 transcript JSONL 记录中补充仅包含元数据的整轮耗时，但只能标注已经由 ACP 回放恢复出的回合。
- 如果 cron session 的 ACP 回放完全为空，Main 的类型化 cron-history API 可以提供计划提示词和完成摘要。当已识别的运行摘要带有 OpenClaw 截断标记时，只有在对应 run 的 transcript 更长且共享完整的已持久化摘要前缀时，Main 才可以恢复最终 assistant 文本。

历史读取最多读取最近 1000 条 transcript 消息。一次成功的实时 prompt 会立即读取一次，并在 1500ms 后重试一次。每个补充路径都必须绑定精确的 session、ACP generation、补充操作，并在适用时绑定当前的用户回合；过期、缺失、重复或有歧义的匹配都会被丢弃。这些路径不得重建普通 assistant 消息、thought、tool、plan、permission、文件活动、缺失回合或另一套 Chat 历史，Main 也不得根据 transcript 伪造原生 ACP 事件。标准 ACP resource 仍是首选；上游提供等价内容后，这些兼容性例外应当移除。

打开其它会话或页面时，尚未完成的 ACP 回复仍会继续流式接收。若在回复完成前返回，ClawX 会恢复最新的内存 timeline 并继续显示实时输出；回复完成后，普通 ACP 历史回放仍是唯一事实来源。

ACP assistant 回合会显示整轮耗时。Live 计时跟随客户端观测到的 prompt 生命周期，并在应用内导航后保持连续；历史耗时由 Electron Main 根据有界的 OpenClaw transcript 时间戳计算，而且只能标注 ACP 回放已经恢复出的回合。

### 附件与生成文件

主进程对拖入、文件选择和能匹配系统剪贴板文件名的粘贴项使用规范化源路径。图片通过 ACP 资源链接传递，避免重复复制到 `media/inbound`。截图等没有稳定文件路径的字节附件仍会受保护地暂存，并以内联图片传输。OpenClaw 的 internal-UI 消息工具已确认投递的生成文件（例如 Excel 工作簿）可以在资源块缺失时恢复为附件。详见[附件访问控制](../../harness/reference/acp-attachment-access-control.md)和[生成媒体与诊断](../../harness/reference/acp-generated-media-and-diagnostics.md)。

ACP Chat 会将标准 ACP resource 渲染为附件。用户选择的图片会显示为缩略图，并在悬停蒙层中显示文件名；其它可用的附件卡片会显示文件名，以及灰色、可截断的来源路径。当前 OpenClaw ACP adapter 遗漏 assistant 媒体时，OpenClaw 持久化的规范媒体事实和显式 assistant `MEDIA:` 指令也可恢复为附件卡片，且不会显示仅用于 transcript 的元数据。现有本地文件引用（包括当前 workspace 外的路径）在每次预览或打开前，都会由 Electron Main 按精确的 session 和 generation 重新验证。AI 生成且可预览的本地附件（包括不超过 20 MB 的 `.docx` 和 `.pptx` 文件）会保留主要的只读应用内预览操作，并提供次级菜单，可通过兼容应用打开，或在 Finder、文件资源管理器或系统文件管理器中显示。对于本地 HTML 附件，该菜单第一项会在右侧预览中打开文件。Office 预览在此处也有相同限制：`.doc` 和 `.ppt` 仍通过系统应用打开，DOCX 的分页效果可能与 Microsoft Word 不同，PPTX 的动画、切换效果和媒体播放不受支持。兼容应用发现仅在 macOS 和 Windows 上可用；在 Linux 上或发现失败时，会静默降级为仅显示文件位置。其它本地文件（包括超过 20 MB 的 Office 文件）会在用户点击后通过系统应用打开。用户选择的文件夹附件在发送后也会保持可用，点击后交给系统文件管理器打开；ClawX 不会读取或预览其中内容。远程 HTTP 和 HTTPS 附件会在用户点击后从外部打开。没有规范媒体事实佐证的普通文本裸路径或行内路径不会被当作附件。

ACP Chat 也可在 runtime 以可信结构化媒体投递图像生成结果时显示生成图片预览。对于可信的 OpenClaw internal-UI 投递和与生图任务关联的最终回复，ClawX 会保留原始的用户可见完成文案，包括只有文本的失败说明，而不会统一替换成通用图片文案。历史 OpenClaw 回放中，assistant 的图片 `MEDIA:` 标记只有在同一会话已记录图像生成任务启动后才会进入内联图片体验。ClawX 通过 Electron Main 的主机媒体处理加载预览，而不是让 Renderer 任意访问文件系统。标准 ACP 图片和 resource 内容仍是首选路径，并会直接渲染。

## ACP 文件活动语义

- 文件活动由成功且已完成的 OpenClaw `write`、`edit` 和 `apply_patch` 调用投影而来。工具识别方式与 OpenClaw 官方 Chat UI 保持一致；仅接收已完成调用的筛选规则是 ClawX 特有的。
- 已创建和已修改的活动行与可预览的 assistant 附件共用同一种文件卡片外壳和**打开方式**菜单，同时保留状态文字及可用的 `+/-` 统计。对于 HTML 文件，菜单第一项会在右侧**预览**中打开文件；已删除的活动行只保留 **Changes** 操作。应用列表、指定应用打开和显示文件位置都会由 Electron Main 根据 workspace 根目录与相对路径分别重新验证；工具路径不会因此变成附件，Renderer 也不会获得规范化系统路径。
- `write` 按工具声明的语义显示：视为创建，并展示为全部新增的差异，即使该路径可能已经存在。
- **Changes** 是按时间顺序记录工具声明活动的会话级记录，不是 Git 输出，也不是相对于已验证源码基线的差异。
- 对每个文件，Changes 在每轮助手回复中最多展示一个 diff 编辑器。可安全串联的片段会合并，独立片段会拼接到同一个编辑器中，但不会被描述为基于完整文件基线的差异。
- Shell 命令、脚本、用户或 IDE 产生的副作用不会被检测。
- 完整的 ACP 回放可以恢复已记录的文件活动；如果回放不完整，ClawX 不会通过回退推断来补造缺失活动。

## 模型兼容性

### 服务注册与能力

新增服务或 OAuth 授权只注册账号、模型和认证协议，保留已有默认模型。没有明确默认值时，对话模型的自动选择会跳过专用生图服务。默认服务的备用模型链只在显式编辑时更新，保留助手独立设置和未知引用。详见[模型配置规则](../../harness/specs/rules/models-configuration-experience.md)。

兼容网关的 `/models` 因非鉴权原因不可用时，密钥校验可用指定模型向 `/chat/completions` 或 `/responses` 发起轻量探测。Anthropic 和 Google 会校验厂商模型目录并显式注册所选模型。兼容中转服务的目录可能不完整，跳过该项比对。中文界面的 TokenDance 支持 PKCE 浏览器 OAuth 和 ClawX 请求归因。生图服务使用独立的 `/v1/images/generations`，不接管聊天请求。

配置同步保留已有的 `input`、`contextWindow` 和 `contextTokens`。已知视觉模型缺少输入声明时可补齐能力，显式纯文本声明优先。未知模型默认按纯文本处理，不按模型名称猜测上下文上限。下表记录本版本的预设和兼容处理，实际可用模型取决于所连接的服务。

| 服务 | 兼容处理 |
| --- | --- |
| Z.AI | 国内站与国际站共用 `zai` 和 `ZAI_API_KEY`，只能选择其一。通用 API 和 Code Plan 分别使用 `/api/paas/v4` 与 `/api/coding/paas/v4`。默认 `glm-5.3-flash` 支持图片，`glm-5.3` 仅支持文本，两者的上下文上限均为百万级 |
| DeepSeek | `deepseek` 使用 `DEEPSEEK_API_KEY`。默认 `deepseek-flash` 和旧别名 `deepseek-v4-flash`、`deepseek-v4-flash-vision-exp` 按支持图片处理，`deepseek-v4-pro` 仍为纯文本 |
| DeepSeek V4.1 Flash（含 `-1017`） | 支持此功能的服务每轮显式传递思考开关。关闭时清除推理强度和回放推理内容，普通开启档位映射为 `high`，`xhigh` 和 `max` 映射为 `max` |
| OpenAI 兼容服务 | 即使默认协议为 Chat Completions，模型 ID 以 `gpt` 开头（不区分大小写）的聊天模型也使用 Responses API，服务端需支持 `/responses`。其他模型沿用原协议。`gpt-6.2-astra` 和 `gpt-6.3-astra` 提供 `low` 到 `max` 的原生思考档位 |
| `qwen4-max` | 在支持思考强度的 OpenAI 兼容服务中，可选择关闭、低、高（默认）和特高。OpenClaw 的 Ultra 模式使用模型的最高档 `xhigh` |
| Anthropic、Google、Moonshot | 预设分别为 `claude-opus-5`、`gemini-3.8-flash`、`kimi-k3`，支持图片输入 |
| OpenRouter | `~deepseek/deepseek-flash-latest` 的 `~` 标识浮动别名，对应的固定版本为 `deepseek/deepseek-v4.1-flash` |
| SiliconFlow | 默认 `zai-org/GLM-5.3` 仅支持文本。需要图片输入时可用 `zai-org/GLM-5.3-Flash` |

### 用量与压缩

当前上下文用量来自活动 ACP 的 `usage_update`。切换模型后，在新用量到达前先采用助手快照中的有效上下文窗口。用量页读取本机会话中的结构化使用记录，优先读取 SQLite，兼容旧的 JSONL 存储。详见[会话存储与读取](../../harness/reference/openclaw-upgrade-repairs.md#sqlite-consumers)。

OpenClaw 2026.10 自行计算压缩预留。启动同步移除 `reserveTokensFloor` 和 `identifierInstructions`，将旧的 `identifierPolicy: "custom"` 改为 `"strict"`。缺少压缩配置时，默认采用 `agents.defaults.compaction.mode = "safeguard"`、`keepRecentTokens = 0`、`recentTurnsPreserve = 0` 和 `midTurnPrecheck.enabled = true`。已有配置中的两个历史保留值仅在缺失时补零，显式设置的保留值和预检查开关继续生效。

## 电脑操作

Electron 主进程的 `EmbeddedCuaDriverHost` 独立管理本机驱动、系统权限和原生 SDK，启动与停止预算分别为 8 秒和 2 秒。通过 `CLAWX_CUA_CONNECTION_FILE` 发布私有连接描述符 `{ v: 2, generation, driverVersion, binaryPath, socketPath }`。助手使用 OpenClaw 的 `exec` 工具按绝对路径和指定 socket 调用内置 CLI，通过支持图片的 `read` 读取工作空间中的截图。此路径无需节点配对、MCP 代理、专用插件或额外下载。

- SDK、驱动和官方技能固定为 0.37.0。主进程的 daemon 和 Gateway 的 CLI 子进程均设置 `CUA_DRIVER_RS_TELEMETRY_ENABLED=false`。该设置从 0.22.0 起获 SDK 支持，作用域限于内置组件。Windows 仍保留 PE 控制台转 GUI 补丁，详见[验证范围与限制](../../harness/reference/computer-use-cli-validation.md)。
- 技能随包提供上游 MIT 文档和许可。启动时逐项比较同名安装，差异版本先暂存再整体替换，发布失败可回滚。符号链接只替换链接本身。详见[技能版本、来源和安装](../../harness/reference/computer-use-skill.md)。
- CLI 支持窗口、辅助功能、菜单、浏览器操作、输入和 `verify_state`。按会话执行有界的 `run_steps` 或 `run_script`，结果不明时重新发现端点并核实状态。取消 `exec` 不保证原生操作立即停止。保持已有沙箱、文件读取和命令审批限制，详见[驱动生命周期和安全边界](../../harness/reference/computer-use.md)。

## 迁移与兼容性

用户操作见[升级与恢复](upgrade.md)。以下条目供排查历史版本兼容问题使用。

- **数据库与凭据**　SQLite 在线备份包含已提交的 WAL 数据。先完成离线 schema 迁移，再恢复扩展和模型凭据，最后启动受管 Gateway。准备失败或取消会阻止本次启动。Doctor 只在能够核实配置缩小源于迁移时保留频道账号。`2026.10.5` 的 schema 25 缺失删除日志修复还须校验助手路径、源数据库、备份、缺失日志凭据及无删除记录。详见[迁移协议](../../harness/reference/openclaw-2026-10-10-upgrade.md)、[旧版工作空间与验证](../../harness/reference/local-061-upgrade-validation.md)和[Windows 扩展升级验证](../../harness/reference/extension-windows-upgrade-validation-20261109.md)。
- **Windows**　迁移时识别旧盘符和网络插件路径，清理失效或指向内置插件的旧加载项，保留有效外部插件和相对包引用。释放父进程持有的文件校验句柄后再清理 SQLite 快照和旧会话导入目录，避免 `EPERM` 或 `ENOTEMPTY`。未设置的启动参数会省略，避免 `Invalid value for env`。见[数据库升级验证](../../harness/reference/windows-sqlite-upgrade-validation-20261109.md)和[启动参数排障](../../harness/reference/gateway-undefined-launch-env-20261111.md)。
- **消息插件**　[版本矩阵](../../harness/reference/openclaw-2026-10-10-upgrade.md#baselines-and-dependencies)记录各插件版本。QQ 从 `@openclaw/qqbot` 迁到 `@tencent-connect/openclaw-qqbot`，默认账号上移到 `channels.qqbot`，开放私聊保留 `openclaw:approval-disabled` 标记。审批、密钥文件和群命令策略交由 Doctor 处理。飞书从 `@larksuite/openclaw-lark` 切换到 `@openclaw/feishu`，可用工具从 39 个变为 14 个。钉钉沿用 `dingtalk` 身份并准备工作台 CLI。升级后首次成功启动的下一次启动前，通过 `openclaw plugins enable --accept-capabilities` 批量处理随包且已启用的待授权插件，直到安装记录或版本变化。
- **附件投递**　排队时按账号、频道、助手默认设置依次查找上限。都未配置时，企业微信与钉钉按 20 MiB、飞书按 30 MiB、微信按 100 MiB 暂存。实际上传仍受平台和文件类型限制。见[附件限额](../../harness/specs/tasks/outbound-media-upgrade.md)。
- **定时任务**　[推理账号迁移](../../harness/reference/cron-inference-upgrade.md)在凭据恢复后、派发前根据已验证快照恢复原账号绑定，保留任务 ID、时间、投递和模型继承策略。凭据不变时保留既有授权。显式锁定模型或禁用回退的设置仍然有效。
- **Windows 后台任务**　对当前任务存储中确认过的旧启动脚本，沿用原命令并等待 Windows Job 完成。已有整体时限继续适用，仅覆盖启动阶段时后台等待上限为 1 小时。隔离会话可用 `exec` 的 `awaitResults: true` 等待命令及后代进程，并使用默认或技能工作目录。通过绝对路径执行 `skills/<技能>/scripts/<文件>.py` 时可不带参数。对于 60 秒任务，带 `--start` 且分阶段超时中有一项超过 60 秒的受支持启动方式，后台等待最多 4 小时。与任务相同的显式执行时限用于启动，其他工具超时及取消仍生效。见[启动器迁移](../../harness/specs/tasks/preserve-scheduled-exec-upgrade.md)和[技能进程监督](../../harness/specs/tasks/supervise-scheduled-skill-workers.md)。

## 启动与退出

Windows 安装版使用构建时验证过的缓存启动 Gateway。缓存缺失或损坏时，ClawX 会读取原始模块。数据库检查和必要的迁移照常执行。缓存校验和命令行补全的延迟检查见 [Windows Gateway 启动说明](../../harness/reference/windows-gateway-startup.md)。

Gateway 冷启动时，连续 180 秒没有输出或总计超过 10 分钟都会触发超时。ClawX 会先回收仍存活但没有完成握手的自管进程。就绪超时和状态锁冲突不会触发 Doctor 修复，也不会删除锁或终止身份不明的进程。取消启动后允许已开始的迁移完成，后续不再自动修复或重试。

已配对的桌面端可提前连接，历史加载和在线模型切换仍需等待助手数据库就绪。只有明确出现 `prepared model runtime publication was superseded` 且没有其他助手仍在准备时，才会在延迟复查后尝试一次受管服务重启。外部 Gateway 不走此路径。见[就绪策略](../../harness/specs/rules/gateway-readiness-policy.md)。

重启时先请求自管 Gateway 正常释放数据库，超时后才强制停止。Windows 会跳过已确认退出进程的身份查询，并复用没有配置频道时已完成的 webhook 检查。恢复旧频道后会重新检查。退出时取消会话写入和排队的启动请求，依次停止 ACP 和受管 Gateway，再由扩展清理临时运行凭据。加密登录状态会保留到下次启动。

## Gateway 存活恢复

Gateway 的存活状态由 Electron 主进程判断。WebSocket pong 是有价值的传输层证据。普通传输丢失时，主进程优先沿既有 Gateway WebSocket 重连路径恢复连接。ClawX 在三分钟没有可信存活信号后，先通过 `system-presence` 验证核心 RPC 路由，再决定是否替换其自身拥有的进程。

| 设计点 | 处置 | 目的 |
| --- | --- | --- |
| 将 pong、任意入站 Gateway 帧和成功 RPC 视为存活信号* | 刷新 `lastAliveAt` 并取消过期的 deadline 回调 | 当连接仍在承载真实流量时，大型 AI 操作（如 Skill 调用、工具调用）可能导致 pong 延迟；避免把这种延迟误判为 Gateway 已死亡 |
| 使用单一三分钟静默 deadline | 180 秒前只记录 heartbeat miss，不修改 socket 或进程 | 在限制自动恢复时间的同时避免仅因 pong 缺失而重启 |
| 在 deadline 到期时验证控制面 | 以 5 秒超时调用一次 `system-presence` RPC，从控制面而非纯 WebSocket 确认 Gateway 状态；成功则恢复正常监控 | 区分事件流暂时安静与无法提供核心读 RPC 的 Gateway |
| 只重启不可用的 ClawX 自管进程 | deadline probe 失败后请求受保护的 Gateway 重启路径 | 恢复真正无响应的本地子进程 |
| 绝不自动停止外部 Gateway | 优先仅替换或重连 ClawX 的 WebSocket，并报告不可用诊断 | 避免向 ClawX 不拥有的进程发出 shutdown |
| 保持权威生命周期路径独立 | 保留现有 WebSocket close 重连、code 1012 reload 恢复、进程退出恢复和手动重启 | 防止重复或竞争性的 stop/start 操作 |
| 不在此路径追踪活跃工作负载 | 无论 chat、tool 或 cron 是否活跃，均使用相同 deadline | 让存活恢复聚焦于防止虚假重启和进程所有权 |

> * 此存活信号设计参考了 [LobsterAI](https://github.com/netease-youdao/lobsterai)。

### 进程模型与 Gateway 排障

「导出问题现场」会收集 ClawX 日志、状态目录下的 `logs` 和临时目录中最新的 OpenClaw 运行日志（Windows 通常为 `%TEMP%\openclaw`）。排查启动延迟时可对照启动阶段、助手就绪时间、CPU 和内存采样、频道状态 RPC 耗时及存活检查触发的重启原因。配置和日志会脱敏。可选的会话以 JSONL 原文导出，归档清单记录实际收集和跳过的条目。详见[问题现场导出实现](../../electron/services/issue-report-api.ts)。

- ClawX 基于 Electron，**单个应用实例出现多个系统进程是正常现象**（main/renderer/zygote/utility）。
- 单实例保护同时使用 Electron 自带锁与本地进程文件锁回退机制，可在桌面会话总线异常时避免重复启动。
- 滚动升级期间若新旧版本混跑，单实例保护仍可能出现不对称行为。为保证稳定性，建议桌面客户端尽量统一升级到同一版本。
- 但 OpenClaw Gateway 监听应始终保持**单实例**：`127.0.0.1:18789` 只能有一个监听者。
- Gateway readiness 以 OpenClaw 的 `system-presence`、`health`、`status` 等核心信号为准；memory 或频道失败会显示为能力降级，而不是全局 Gateway 故障。
- 可用以下命令确认监听进程：
  - macOS/Linux：`lsof -nP -iTCP:18789 -sTCP:LISTEN`
  - Windows（PowerShell）：`Get-NetTCPConnection -LocalPort 18789 -State Listen`
- 点击窗口关闭按钮（`X`）默认只是最小化到托盘，并不会完全退出应用。请在托盘菜单中选择 **Quit ClawX** 执行完整退出。
