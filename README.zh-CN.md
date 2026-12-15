
<p align="center">
  <img src="src/assets/logo.svg" width="128" height="128" alt="ClawX Logo" />
</p>

<h1 align="center">ClawX</h1>

<p align="center">
  <strong>OpenClaw AI 智能体的桌面客户端</strong>
</p>

<p align="center">
  <a href="#为什么选择-clawx">为什么选择 ClawX</a> •
  <a href="#快速上手">快速上手</a> •
  <a href="#系统架构">系统架构</a> •
  <a href="#开发指南">开发指南</a> •
  <a href="#参与贡献">参与贡献</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-MacOS%20%7C%20Windows%20%7C%20Linux-blue" alt="Platform" />
  <img src="https://img.shields.io/badge/electron-40+-47848F?logo=electron" alt="Electron" />
  <img src="https://img.shields.io/badge/react-19-61DAFB?logo=react" alt="React" />
  <a href="https://discord.com/invite/84Kex3GGAh" target="_blank">
  <img src="https://img.shields.io/discord/1399603591471435907?logo=discord&labelColor=%20%235462eb&logoColor=%20%23f5f5f5&color=%20%235462eb" alt="chat on Discord" />
  </a>
  <img src="https://img.shields.io/github/downloads/ValueCell-ai/ClawX/total?color=%23027DEB" alt="Downloads" />
  <img src="https://img.shields.io/badge/license-MIT-green" alt="License" />
</p>

<p align="center">
  <a href="README.md">English</a> | 简体中文 | <a href="README.ja-JP.md">日本語</a> | <a href="README.ru-RU.md">Русский</a>
</p>

---

## 概述

**ClawX** 是连接强大 AI 智能体与普通用户之间的桥梁。基于 [OpenClaw](https://github.com/OpenClaw) 构建，它将命令行式的 AI 编排转变为易用、美观的桌面体验——无需使用终端。

无论是自动化工作流、连接通讯软件，还是调度智能定时任务，ClawX 都能提供高效易用的图形界面，帮助你充分发挥 AI 智能体的能力。

ClawX 预置了最佳实践的模型供应商配置，原生支持 Windows 平台以及多语言设置。上下文压缩预留由 OpenClaw 自行计算；已完成的回合会通过摘要延续，而不会在压缩后逐字重放。当然，你也可以通过 **设置 → 高级 → 开发者模式** 来进行精细的高级配置。

<p align="center"><strong style="font-size:1.1em; text-decoration: underline;">如需完整的企业版、专属服务支持或面向您业务场景的定制化落地辅导，请联系 <a href="mailto:public@valuecell.ai">public@valuecell.ai</a>。</strong></p>

## 截图预览

<table>
  <tr>
    <td align="center"><img src="resources/screenshot/zh/chat.png" alt="Chat"><br><em>聊天界面</em></td>
    <td align="center"><img src="resources/screenshot/zh/cron.png" alt="Cron"><br><em>定时任务</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/zh/skills.png" alt="Skills"><br><em>技能管理</em></td>
    <td align="center"><img src="resources/screenshot/zh/channels.png" alt="Channels"><br><em>频道管理</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/zh/models.png" alt="Models"><br><em>模型配置</em></td>
    <td align="center"><img src="resources/screenshot/zh/settings.png" alt="Settings"><br><em>设置</em></td>
  </tr>
</table>
## 为什么选择 ClawX

构建 AI 智能体不应该需要精通命令行。ClawX 的设计理念很简单：**强大的技术值得拥有一个尊重用户时间的界面**。ClawX 直接基于官方 OpenClaw 核心构建。无需单独安装，我们将运行时嵌入应用内部，提供开箱即用的无缝体验，并致力于与上游 OpenClaw 项目保持严格同步，确保你始终可以使用官方发布的最新功能、稳定性改进和生态兼容性。

| 痛点 | ClawX 解决方案 |
|------|----------------|
| 复杂的命令行配置 | 一键安装，在欢迎页完成首次设置 |
| 手动编辑配置文件 | 可视化设置界面，实时校验 |
| 进程管理繁琐 | 自动管理网关生命周期 |
| 应用更新 | 启动时检查新版本，并在下载或安装前提示确认 |
| 多 AI 供应商切换 | 统一的供应商配置面板 |
| 技能/插件安装复杂 | 内置技能市场与管理界面 |

### 功能特性

任务首页采用柔和的中性色、简洁标题、带类别色的技能入口，以及紧凑 footer 的输入框。侧栏搜索按钮或 Cmd/Ctrl+K 可按标题、助手和工作空间检索全部已同步任务，覆盖折叠分组及“加载更多”后的任务。任务菜单提供置顶、取消置顶、重命名和删除；置顶区只显示一份任务，并由 Main 进程将稳定会话 key 保存到 ClawX 本地设置。目录短暂缺失不会清理置顶，删除成功后才清理。

会话没有可用标题时，侧栏显示第一条用户消息。定时任务用时钟图标标识。

有会话运行时，ClawX 在实时状态通知之外，每隔 10 秒统一查询 Gateway 会话列表，恢复遗漏或过时的结束状态。已知会话全部空闲或 Gateway 不可用时停止核对；查询失败不会将会话判为完成。

侧栏提供新任务、独立的技能与助手、AI 模型、消息遥控、定时任务、电脑操作和最近任务入口。技能和助手页沿用其他管理页的标题、副标题与操作布局，不再重复展示页内导航。**设置**使用横向页签切换**通用、高级、关于与帮助**。高级聚合为服务与隐私、开发者工具两块；开启开发者模式后，代理、运行信息与诊断以条目形式展示，不再各自占用卡片。按协议配置的代理字段默认折叠，收起不会丢失填写内容。OpenClaw 控制台仍在高级中。旧设置内的模型、消息遥控、电脑操作链接会跳转到对应侧栏页面，并保留模型页签参数。

**设置 → 通用 → 回复展示**默认为「简练」。回复完成且有正文时，点击「用时」可按原顺序查看思考和工具调用。「详细」在对话中直接展示过程，并将连续的工具调用分组。两种模式下，点击「思考」可展开思考内容，点击单条工具调用可查看输入和输出。展开时当前行保持原位，工具输入和输出中的长行会自动换行。

定时任务按启用状态和上次运行结果筛选，已暂停的任务也可能出现在「上次失败」中。点击卡片上的「立即运行」可确认任务名和结果去向，再单独运行一次。创建和编辑任务时可独立滚动表单，保存与取消固定在底部。电脑操作分别展示驱动状态与系统权限，缺少权限时显示请求入口和授权说明。

首次使用**消息遥控**时，点击应用卡片即可配置。右上角的**添加账号**可接入新应用或为已有应用添加账号。列表按应用分组，每行显示连接状态，可分配助手、编辑配置或重新扫码。行末菜单可删除单个账号，点击应用名可移除应用及其全部账号。飞书配置直接填写应用凭据，WhatsApp 在生成二维码后展示手机端的扫码步骤。

助手对应持久的 OpenClaw Agent。卡片展示默认模型、资料目录、消息入口和可用的会话活动；「开始任务」会选定该助手及其工作空间，保留未发送草稿，不自动发送。详情弹窗通过「概览」「资料与记忆」分区，名称和模型修改在点击保存后生效，SOUL.md 在资料页单独编辑保存。模型从已配置列表选择，并同时显示提供商；已有的列表外模型引用会原样显示，直到主动选择并保存其他模型才更新。「资料与记忆」复用添加服务的分栏布局：左侧文件树，右侧直接嵌入共享工作空间预览，不再另开抽屉。文件树包含固定资料和可折叠的 memory 目录，日期日志完整列出、按日期倒序排列；默认选中存在的 SOUL.md，日志正文在选中时读取。进入资料页时更新文件列表，不另设刷新按钮；编辑工作方式时保留原文件标题栏和正文边距。切换文件或标签时保留树的滚动位置与工作方式草稿。窄窗口通过返回按钮在文件树和预览之间切换。新建时可选填工作方式，写入新助手的 `SOUL.md`；复制主助手初始设置是一次性复制，不包含对话和累积记忆，并继续遵守既有文件权限及只读限制。

技能菜单保留原始名称和简介，来源仅显示一次并本地化，各下拉选项使用统一间距，单行选项紧凑展示，带简介的选项随内容增高，自绘选择菜单以淡蓝底色和蓝点表示选中态。对话模型选择器按提供商分组，每组仅显示一次提供商名称。全局滚动条使用窄透明轨道，悬停时淡显滑块。下拉菜单、选择器和富交互浮层统一使用 Radix，实现键盘交互和轻量进出动画，并适配减少动态效果设置。

工作空间与预览共用当前选中的文件，目录标题及操作收进左侧文件栏，与右侧单行文件标题并排对齐，文件标题由灰色目录和深色文件名组成，空间不足时优先省略目录、保留文件名。完整目录树提供已加载目录中的文件名搜索、带悬停提示的隐藏文件开关及收起全部操作。分栏支持鼠标和键盘调整，文件头统一提供复制路径和显示所在位置。「本次改动」显示当前对话的文件改动数量。点面板右上角的最大化图标可占满导航侧栏右侧的区域。还原回到展开前的分栏宽度，关闭后重新打开使用默认宽度。窄窗口在对话区内使用抽屉，提供返回文件列表入口，也可以最大化和还原。


启动后首页打开新的任务草稿，发送首条消息时创建会话。未发送的附件预览位于输入框内部、文字输入区上方。输入框显示执行助手；选择其他助手会开启新任务、保留未发送文字和附件，并在发送前同步模型、技能和工作空间。「选择 Agent」列表显示各助手的默认模型，已有对话从侧栏打开。侧栏仅为非默认助手的会话显示名称标签，所有会话的悬停提示均保留所属助手。

聊天与定时任务输入框共用 Lexical 编辑器，技能以可整体删除的 `/skill` token 展示。在内容开头输入 `/` 可筛选当前助手可用的技能，使用方向键与 Enter 或点击选择，Escape 关闭候选并保留文字。支持撤销、重做及复制粘贴，发送给 OpenClaw 的内容仍是纯文本。在聊天中输入 `/` 还会列出常用的 OpenClaw 命令。选择命令只会填入草稿，输入完整命令（如 `/status` 或 `/compact`）后可按 Enter 发送。

- **🎯 零配置门槛**：从安装到第一次 AI 对话，全程指引式图形界面，无需终端命令、YAML 配置或环境变量。
- **💬 智能聊天界面**：多会话上下文与历史记录，流式 Markdown 渲染（语法高亮、CJK 排版、表格、KaTeX 公式）、明确的执行助手选择与 `/技能` 内联卡片，内嵌子 Agent 状态、实时只读下钻及直接返回父会话，工作空间优先的会话侧边栏，以及 Markdown、`.docx`、`.pptx` 和本地 HTML 的只读预览。使用 **Cmd+N**（macOS）、**Ctrl+N**（Windows/Linux）或**文件 → 新对话**，可在当前窗口中新建会话。
- **任务首页**：居中输入框上方固定显示文档、表格、演示文稿、PDF、电脑操作和创建技能入口，加载期间置灰，确认可用后启用；短期缓存避免新对话重复等待，技能变更后刷新，点击仅插入技能标记，保留草稿且不自动发送。工作空间与连接状态收进贴底 footer，模型选择位于语音和发送按钮旁。
- **🎙️ 语音转文字输入（开发者模式）**：在“设置”中开启**开发者模式**后，可在聊天输入框点击麦克风按钮进行语音口述，录音经自定义的语音转写服务识别后插入光标处。前往 **AI 模型 → 语音转写** 选择服务商预设（OpenAI、Groq、硅基流动或阿里云百炼）并配置 API 密钥。自定义服务使用 OpenAI Audio Transcriptions。
  - 点击麦克风时会检查权限。若访问被拒绝，对话框提供「打开系统设置」操作；策略限制可能需要管理员处理。macOS 用户请在「隐私与安全性 → 麦克风」中启用 ClawX，然后完全退出并重启。开发环境中权限可能属于启动它的 IDE 或终端，也需要重启。Windows 用户需允许桌面应用访问麦克风。关闭对话框后再次点击麦克风重试，录音不会自动开始。
- **🤖 Agent 生命周期管理**：可在桌面端创建和管理专用 Agent。删除非默认 Agent 时必须明确确认；此操作会永久删除其由 ClawX 管理的工作空间及所有关联聊天记录，相关会话和已删除的工作空间条目会立即从聊天界面消失且无法恢复。
- **🧰 导出问题现场**：使用侧边栏快捷入口，或前往“设置 > 关于与帮助”查看导出内容，即可在桌面生成包含已脱敏 OpenClaw 配置和可用诊断日志（ClawX 日志、`~/.openclaw/logs`，以及 OpenClaw 临时目录中最新的运行日志，例如 Windows 上的 `%TEMP%\openclaw`）的 ZIP。会话为可选项；如有选择，则一并包含可用的会话 JSONL，完成后 ClawX 会显示保存路径。遇到网关重启慢或无响应时，在问题发生后直接导出即可；ClawX 会自动记录启动阶段、直到 Agent 就绪的耗时，以及可获取的 CPU 和内存诊断信息，无需运行命令或开启调试开关。
- **📡 多频道管理**：首次使用时直接选择应用。之后用「添加应用」接入新服务，或在已配置的应用里「添加账号」。每个账号单独显示连接状态和助手绑定。内置腾讯官方个人微信渠道插件，以及映射到现有 `dingtalk` 身份的官方钉钉连接器。添加钉钉或升级已有钉钉配置后，ClawX 会配置随包提供的工作台 CLI，并提供可选的钉钉工作台 OAuth，用于日历、文档等 `dws` 技能；跳过授权不影响聊天，之后也可从已配置频道发起或取消授权。组织主管理员需要先在钉钉开发者后台开启“允许成员通过 CLI 访问其个人数据”。
- **⏰ 定时任务自动化**：可视化定义触发器与时间间隔，让 AI 智能体 7×24 小时自动运行；支持周期（每小时/每天/工作日/每周/自定义 cron）与单次执行，并可将结果自动投递到外部频道。ClawX 会隐藏 OpenClaw 管理的内部维护作业，并默认关闭记忆梦境功能。 微信接收目标来自所选发送账号的已有会话，兼容迁移到 OpenClaw 2026.10.10 的会话；尚无会话时，请先向该微信机器人发送一条消息。
- **🧩 可扩展技能系统**：本地优先的技能管理，扫描托管与 workspace 技能目录，无需依赖 Gateway 即可启用或停用技能；预装文档处理技能（`pdf`、`xlsx`、`docx`、`pptx`）。

技能页只保留一行搜索与状态筛选，紧凑卡片展示原始名称、简介、来源标签和独立开关。托管目录中的非核心技能可直接从卡片卸载，确认后会删除本地文件和配置。技能市场不可用时也能卸载。版本、文件列表与路径保留在居中、可滚动的只读详情弹窗中。点击文件后在右侧抽屉中直接复用工作空间阅读器、文件头和文件操作；Markdown 预览在正文上方提供默认展开的「元信息」，可手动收起，完整展示 YAML/TOML frontmatter 原文，保留缩进和多行内容。关闭抽屉后保留详情滚动位置，焦点返回对应文件。技能阅读位置与对话选中文件各自独立，关闭详情后焦点返回原卡片。「添加技能」在弹窗中打开技能市场，并保留本地列表及筛选状态；市场不可用时隐藏入口。

技能、模型、Agents、频道、定时任务、设置和操作计算机页统一采用紧凑系统字体标题、页面边距与描边卡片。

使用 API 密钥或 OAuth 添加对话服务会保留 OpenClaw 的默认模型。未设置默认模型时，OpenClaw 自动选择对话模型会跳过 ClawX 的专用生图端点。

在 OpenClaw 中明确指定默认对话模型后，可在该服务的 **AI 模型 → 对话模型 → 编辑配置 → 高级配置** 中设置同服务及跨服务备用模型。修改仅作用于原生默认回退链。助手独立配置和任务中明确选择的模型仍遵循各自的策略。仅修改服务名称或凭据会保留原有回退链。

AI 模型通过对话模型、语音转写、图像生成和用量四个同级页签管理服务连接与可用模型。紧凑服务行直接提供带悬停提示的编辑、删除图标按钮，展示名称、域名、模型和凭据状态，不再提供全局默认模型选择或默认服务标签。页签下保留说明副标题，去掉重复的标题与图标；语音和图像的编辑按钮收进配置摘要行。新建助手时选择模型，也可在助手详情中调整；两处复用对话输入框的分组模型选择器，保留模型图标与键盘操作。存量助手的原生配置与继承关系原样保留，不做迁移或自动补写；浏览、关闭页面不会把继承模型固化，只有主动选择才更新对应助手。对话输入框仅切换当前任务的模型，不会修改 Agent 配置；草稿选择在首次发送时通过原生会话 API 保存。新增和编辑复用有尺寸约束的配置弹窗，保留密钥校验、OAuth 及模型 ID 不可修改的兼容限制。编辑时展示只读模型列表；新增服务仅接受单个模型 ID，不支持逗号分隔。添加服务时在左侧选择提供商及其地区版本，在右侧填写配置，操作按钮固定在弹窗底部。切换认证方式会保留已填内容。通用 API 和 Code Plan 分别记住各自的 URL 和模型 ID。OAuth 授权会将填写的模型 ID 一并保存。语音和图像页展示已保存的配置摘要。配置弹窗左侧用于选择语音服务或图像配置分区，右侧填写配置。图像生成的测试与诊断位于「高级配置」。用量页在顶部选择时间范围，明细可单独按模型与服务商筛选；切换图表或刷新时保留明细页码。用量与费用来自本地运行记录，不代表服务商账单。
- **🔐 安全的供应商集成**：支持 OpenAI、Anthropic、Z.AI / GLM 等供应商，凭证经系统原生密钥链安全存储，同时提供自定义 Provider 与兼容网关的降级探测；中文界面的供应商目录还会提供 TokenDance，支持带 PKCE 与 ClawX 请求归因的浏览器 OAuth。在开发者模式下，请前往 **AI 模型 → 图像生成** 配置生图端点；生成完成的图片会直接显示在聊天中，而不会暴露 OpenClaw 的原始 `MEDIA:` 路径。
- **💻 本机 Computer Use**：在 macOS 13+（Intel 或 Apple 芯片）和 Windows x64 上，Agent 可通过内置的原生 CUA CLI 操作窗口、辅助功能元素、菜单和桌面，并验证结果。主显示器截图和输入能力继续保留。驱动在本机运行，不需要 OpenClaw 节点配对或运行时额外下载组件。
- **🌙 自适应主题**：支持浅色、深色与跟随系统主题。
- **🚀 开机启动控制**：在 设置 → 通用 中开启开机自动启动。
- **🔔 更新提示**：启动时自动检查新版本，由你决定是否下载或安装更新。

> 对于功能细节的完整说明，请参阅 [docs/zh-CN/features.md](docs/zh-CN/features.md)。

### 典型使用场景

- **🤖 个人 AI 助手**：配置一个通用 AI 智能体，可以回答问题、撰写邮件、总结文档并协助处理日常任务——全部通过简洁的桌面界面完成。
- **📊 自动化监控**：设置定时智能体来监控新闻动态、追踪价格变动或监听特定事件，结果将推送到你偏好的通知渠道。
- **💻 开发者效率工具**：将 AI 融入你的开发工作流，使用智能体进行代码审查、生成文档或自动化重复性编码任务。
- **🔄 工作流自动化**：将多个技能串联起来，创建复杂的自动化流水线——处理数据、转换内容、触发操作，全部通过可视化方式编排。

## 快速上手

### 系统要求

- **操作系统**：macOS 11+、Windows 10+ 或 Linux（Ubuntu 20.04+）
- **Computer Use**：macOS 13+ x64/arm64，或 Windows 10+ x64；ClawX 在其他受支持平台上仍可正常使用，但不提供此功能
- **内存**：最低 4GB RAM（推荐 8GB）
- **存储空间**：1GB 可用磁盘空间

### 安装方式

#### 预构建版本（推荐）

从 [Releases](https://github.com/ValueCell-ai/ClawX/releases) 页面下载适用于你平台的最新版本。

#### 从源码开始

```bash
# 克隆仓库
git clone https://github.com/ValueCell-ai/ClawX.git
cd ClawX

# 初始化项目
pnpm run init

# 以开发模式启动
pnpm dev
```

Windows 稳定版在生成更新元数据前使用 SSL.com eSigner 签署应用、NSIS 卸载器和安装器。Windows 的 alpha 和 beta 版跳过签名。详见 [Windows 签名与候选包验收](harness/reference/windows-production-signing.md) 和 [正式发版步骤](harness/reference/windows-production-signing.md#publish-a-release)。只做测试时请选择 **Windows Build Test**。手动运行 **Release** 也可能覆盖 OSS 上的线上更新源。

### 首次启动

在欢迎页选择语言，查看本地 OpenClaw 服务、Python 3.12 和模型服务的状态。点击**配置模型**可添加首个服务或检查已有账号。也可以选择**先看看**，进入 ClawX 后再到 **AI 模型**中设置。

本地服务启动时，ClawX 会在后台用内置的 `uv` 查找 Python 3.12，缺少时才会下载。仅部分技能需要 Python，准备期间可直接进入应用，失败后可重试。模型服务的「已配置」表示已有配置，不代表已验证网络连通性或账号额度。

### 升级已有 OpenClaw 数据

Windows 升级修复会使用内置 npm，并将旧版图像模型设置迁移到 `agents.defaults.mediaModels.image`。如果已升级到 0.7.0，启动时出现 `spawn npm.cmd ENOENT`，或提示无法识别 `imageGenerationModel`，可按以下步骤恢复。

1. 从系统托盘退出 ClawX。备份整个 OpenClaw 状态目录（默认为 `%USERPROFILE%\.openclaw`），保留现有数据库和迁移备份。
2. 打开状态目录中的 `openclaw.json`。如果 `agents.defaults` 下有旧字段 `imageGenerationModel`，请检查主文件及 `$include` 引用文件中的 `mediaModels.image`。如果已有模型，保留它在原文件中的配置。如果主文件的 `image: null` 覆盖了引用文件中的模型，删除主文件中的这个空值，让引用文件中的模型及其选项生效。如果生效值仍然缺失或为 `null`，则将旧模型的完整值写入 `mediaModels.image`，包括原有的 `primary`、`fallbacks` 和 `timeoutMs`。从定义旧字段的文件中删除 `imageGenerationModel`，保留其他媒体设置后保存。
3. 使用平时运行 ClawX 的 Windows 账户，在包含 `ClawX.exe` 的目录打开 PowerShell，运行 `npm.cmd --version`。如果找不到命令，请将带有 npm 的 Node.js 安装目录加入 PATH，在同一目录重新打开 PowerShell 并确认版本。如果配置了 DeepSeek 等供应商，Doctor 可能需要访问 npm 软件源来安装对应插件。
4. 在刚刚成功显示 npm 版本的 PowerShell 窗口中运行 `.\ClawX.exe`。等待 Doctor 自动修复结束，确认网关已就绪。若仍启动失败，打开 **设置 → 高级 → 开发者 → 运行 Doctor 并修复**。修复成功后重启网关，再次确认就绪状态。

Windows 升级会识别旧安装遗留的盘符路径和网络插件路径，从旧版加载列表中清理已失效或指向内置插件的路径，并保留仍存在的外部插件和相对包引用。

从 ClawX 0.6.1 升级时，有效的多 Agent 配置会保留各 Agent 原先实际使用的工作区，以及配置中旧默认 Agent 的职责。Agent 设置、后续 Agent 编辑和工作区准备使用一致的运行时路径规则；显式配置的外部工作区保留原路径。

在聊天输入框中选择具体模型后，只有当前会话的后续消息会使用它。选择器显示当前模型，菜单列出已配置的模型。尚未选择模型的会话会自动使用 Agent 的默认模型；选择后会为当前会话保存该模型。从 0.6.1 升级时，原有的 Agent 默认模型和会话独立选择的模型都会保留。

在已配置的 OpenAI 兼容服务中，ClawX 会将 `gpt-6.2-astra` 识别为 Responses 推理模型，并提供从 low 到 max 的原生思考档位。

聊天模型支持思考档位时，模型按钮会同时显示模型名和当前档位。打开后可以切换模型，并在面板底部调节「思考强度」。拖动滑块预览档位，松开后应用到当前会话。可选档位由 OpenClaw 根据所选模型提供。点击「恢复默认」即可使用模型的默认档位。

企业 DeepSeek V4.1 Flash（含 `-1017` 型号）会在请求中显式传递思考开关。选择「关闭」会要求网关关闭思考，普通开启档位发送 `high`，`xhigh` 和 `max` 均发送 `max`。

在输入框的「选择 Agent」菜单中选择其他助手，会新建任务并带上未发送的文字和附件。已有对话可从侧栏打开。

ClawX 支持从官方 0.6.1（OpenClaw `2026.7.1-2`）或使用 `2026.10.5` 的 main 构建直接原地升级到 `2026.10.10`。启动写入前会在 OpenClaw 状态目录保留独立的 `backups/clawx-openclaw-2026.10.10-pre-migration` 快照，不复用 10.5 快照。私有快照包含配置、频道凭据、旧历史、插件文件、媒体以及配置的外部 Agent/会话存储；SQLite 在线备份包含已提交的 WAL 数据。备份失败即停止启动，Gateway 就绪不会删除快照。OpenClaw 先完成 schema 迁移，ClawX 再同步凭据，中断后可以重试。工作区和运行时二进制不在备份范围内。请保留对应旧安装包，验证升级后再删除快照；快照含密钥，请勿分享。

从 0.6.1 升级时，如果 ClawX 能核实配置文件变小是迁移造成的，Doctor 会保留迁移后的频道账号。配置出现其他异常改动时，Doctor 仍按原有规则检查和恢复。

需要回退时，先退出所有 ClawX、Gateway 和 Doctor 进程，再用 Node 24.16+（24.x）或 26.1+ 执行 `node <应用资源目录>/cli/restore-openclaw-upgrade.mjs <快照目录> --confirm-stopped`。恢复工具验证文件哈希，一并恢复配置、数据库和插件文件，并通过恢复日志保留被替换的新版数据；恢复中断后，在当前配置可读的前提下再次执行会先撤销未完成的恢复。工具按 JSON5 解析当前配置，同时检查当前、快照和默认端口；配置缺失、不可读或无效时拒绝恢复。如果中断时配置已被移走，须先按下方说明手工恢复当前配置。请保留工具旁的 OpenClaw 资源目录，其中包含 JSON5 解析依赖。恢复后请先安装对应的旧版 ClawX 再启动，否则新版应用会再次迁移旧数据库。详见[升级和恢复说明](harness/reference/openclaw-2026-10-10-upgrade.md)。 Windows 可使用安装目录内的 `resources/bin/node.exe`，恢复前须退出托盘中的 ClawX，并沿用原 Windows 用户配置目录。

Windows 版从 0.6.1 直接升级时，如果需要迁移数据库，ClawX 会自动使用随附的 Node.js 运行 Doctor。即使迁移超过五分钟，聊天页也会等到 Gateway 确认会话数据库就绪后再加载历史对话。Gateway 启动后，原有定时任务恢复调度。

Windows 上清理 SQLite 临时快照和旧会话导入目录时，会先释放父进程保留的文件身份校验句柄，再删除临时数据库，避免 Doctor 自身的句柄导致升级检查或会话迁移报 `EPERM`、`ENOTEMPTY`。详见[本机升级验证记录](harness/reference/windows-sqlite-upgrade-validation-20261109.md)。

Doctor 也识别已验证的 `2026.10.5`/schema 25 情况：首次启动 Gateway 前保存 Provider，导致旧版未初始化删除日志。恢复仍须满足配置的 Agent 路径一致、原始数据库来源未变化、存在缺失日志恢复凭据、没有删除记录且备份验证通过等条件。

扩展恢复运行时凭据时也遵循同样的升级顺序：先保留快照、完成离线 schema 准备，再恢复扩展所需的配置，最后启动 ClawX 管理的 Gateway。准备失败或被取消会阻止该次启动，不会强行向旧 schema 写入凭据。验证范围和限制见[企业版升级验证记录](harness/reference/enterprise-windows-upgrade-validation-20261109.md)。

旧定时任务可在开源版或企业版凭据恢复后、按计划派发前，根据经过校验的迁移前快照补齐推理账户绑定。恢复要求沿用原账户，并保留任务 ID、时间安排、投递设置和默认模型继承方式。同步未变更的凭据会保留已有授权；账户缺失、有歧义或已更换时会留下诊断，不会静默改用其他账户。远端模型下线后，任务可沿用原服务商和账户使用已配置的备选模型；显式模型锁定或禁用回退的设置仍然有效。详见[定时任务迁移及验证限制](harness/reference/cron-inference-upgrade.md)。

在 Windows 上升级时，ClawX 会从当前使用的定时任务存储中识别启动后台 worker 后立即返回的旧脚本。ClawX 继续使用原来的启动命令，等待其 Windows Job 完成。如果任务自定义了 600 秒等执行时限，worker 沿用该时限。旧设置只覆盖启动阶段、且无法确认整个后台任务所需时长时，迁移后的作业上限为 1 小时。

在 Windows 上，隔离会话中的定时任务可以通过 `exec` 的 `awaitResults: true` 等待命令及其子进程执行完毕，也可以指定技能目录作为工作目录。Gateway 会持续监管子进程，直到执行完成、任务取消或达到时限。

在 Windows 上，独立会话的定时任务可以用绝对路径运行已安装技能的 Python 入口（`skills/<技能>/scripts/<文件>.py`），无需传入脚本参数。如果脚本在任务时限内正常退出，且 Windows Job 中仍有后台进程，Gateway 会继续等待，最长一小时。对于时限为 60 秒的任务，如果命令使用 Python 脚本的绝对路径、`--start` 和分阶段超时参数，且至少一个阶段超过 60 秒，后台进程最长可运行四小时。

这两类命令都可以从默认工作目录或脚本目录执行。exec 重复指定与定时任务相同的时限时，该值用于启动阶段。其他显式 exec 时限、已配置的工具时限和取消操作仍然生效。

没有需要迁移的定时任务时，Gateway 也能正常启动。创建进程前会省略未设置的可选启动参数，避免升级后出现 `Invalid value for env`。详见[故障定位及验证](harness/reference/gateway-undefined-launch-env-20261111.md)。

应用退出时会取消会话写入和排队的启动请求，先停止 ACP 和 ClawX 管理的 Gateway，再由扩展清理临时运行时凭据。加密登录状态保留供下次启动恢复，整个退出流程仍受原有超时限制。

官方 Discord、飞书和 WhatsApp 依赖同步到 `2026.10.10`；企业微信升级到 `2026.10.30` 以适配当前配置 API，钉钉保持 `0.8.26`，微信保持 `2.4.10`。飞书沿用 main 已有迁移逻辑。

网关将待发附件放入队列时，依次使用账号、频道、智能体默认设置中已有的大小上限。如果都未设置，升级后会自动采用对应的暂存上限，企业微信和钉钉为 20 MiB，飞书为 30 MiB，微信为 100 MiB。实际上传仍遵循各频道对不同文件类型的限制。

OpenClaw 2026.10.5 更换了两个渠道插件，ClawX 会在首次启动 Gateway 前完成迁移。QQ 机器人从 `@openclaw/qqbot` 切换到腾讯 QQBot 2.0（`@tencent-connect/openclaw-qqbot`，插件 id `openclaw-qqbot`），默认账号移到 `channels.qqbot` 顶层，原本开放的私聊保持开放（使用审批标记 `openclaw:approval-disabled`）。带审批、密钥文件或群命令策略的 QQ 机器人配置交给 OpenClaw Doctor 处理。飞书从 `@larksuite/openclaw-lark` 切换到官方 `@openclaw/feishu`，应用凭据保持不变；官方插件提供 14 个飞书工具（原为 39 个），不再提供日历、任务、用户 OAuth、表格和搜索类工具。

OpenClaw 2026.10 要求对非官方安装的插件授权其能力。ClawX 会为自带且已启用的插件（钉钉、企业微信、飞书、QQ 机器人和 OpenAI 图片中转）记录授权。升级 OpenClaw 后，新版 Gateway 需要先成功启动一次。下次启动时，ClawX 会在 Gateway 启动前执行 `openclaw plugins enable --accept-capabilities`，批量处理待授权的插件，因此这次启动可能较慢。后续启动会复用结果，直到插件安装记录或 OpenClaw 版本发生变化。ClawX 不会启用你关闭的插件，也不会替你自己安装的插件授权。

重开 ClawX 或在设置里手动重启网关时，已配对的桌面端可以在网关启动期间提前连接。网关确认 Agent 数据库可用后，聊天页面才会加载已有会话。覆盖升级后的首次启动可能需要迁移数据库和频道插件。如果还有待处理的插件授权，升级后第一次手动重启网关也会包含这段时间。

### 本机 Computer Use

ClawX 内置 CUA SDK 和 Driver **0.37.0**。在 macOS 和 Windows 上，Main 的嵌入式 daemon 选项和 Gateway 启动的 CLI 环境均设置 `CUA_DRIVER_RS_TELEMETRY_ENABLED=false`，关闭 CUA 产品遥测。SDK 从 0.22.0 起允许此环境变量，取代了 0.21.0 仅关闭 CLI 遥测的临时方案。此设置不会修改系统环境变量、独立 CUA 安装的设置或 ClawX 自身的遥测偏好。

Windows 的 PE 控制台子系统转 GUI 补丁仍与遥测关闭设置一起保留。新版 SDK 已抑制内嵌 daemon 的控制台窗口，但不代表所有 CLI 子进程路径均已验证；重新构建的 Windows 启动、CLI 输出和闪窗行为仍需原生验证。详见[验证历史与限制](harness/reference/computer-use-cli-validation.md)。

请使用支持图片输入的模型和服务端点。截图成功不代表模型能看到图片。同步提供商时会为已识别的视觉模型补齐缺失的输入能力元数据，同时保留显式纯文本声明；未知模型仍按纯文本处理。如果提示不支持图片，请检查当前提供商和模型，不要继续盲目键盘输入。

Computer Use 是可选功能，**默认关闭**，包括尚未明确选择的已有安装。请先在设置中开启**开发者模式**，再进入**电脑操作**启用此功能。开关在重启后保留。Electron Main 持有内置驱动服务并管理权限；关闭会停止该服务并删除私有连接描述符。该能力不涉及远程发现或 OpenClaw 节点配对。
CUA 与 Gateway 独立初始化。Main 在 SDK 就绪握手后发布连接信息，启动预算为 8 秒，停止预算为 2 秒；退出应用会取消正在进行的原生启动。电脑操作页在开关下方显示实时驱动状态，单独列出 macOS 权限。驱动运行时，可从此页进入新任务并插入可用的 `/computer-use` 技能，保留草稿且不会自动发送。仅在驱动启动失败或意外退出时显示**重试启动**。
Gateway 冷启动的就绪等待有明确上限，并按 Gateway 的输出计时：连续 180 秒没有输出，或总计超过 10 分钟，即判定启动失败。如果自有进程仍存活但一直不提供就绪握手，Main 会先回收该进程，再安排恢复。就绪超时和状态所有权锁冲突不会触发 Doctor 修复。锁冲突会保留具体诊断供排查，ClawX 不会删除锁或终止身份未经确认的锁持有进程。停止启动后，该次启动流程不会再拉起 Doctor 或重试；已开始的迁移允许完成，但不会接着重启网关。

重启自有网关时，ClawX 会先请求正常关闭，让运行时释放数据库所有权，再启动新进程；退出应用时也会等待清理结束。无响应时仍会在等待上限后强制停止。Windows 启动会跳过对已确认退出进程的耗时身份查询，并复用未配置频道已完成的 webhook 兼容检查。恢复旧频道配置后，仍会执行必要的迁移检查。

连接建立后，Agent 数据库仍可能在后台准备。准备就绪前不能切换模型；耗时较长的准备不会被打断，准备失败也不会误报为就绪。对于特定的 `prepared model runtime publication was superseded` 启动竞争，ClawX 会在延迟检查后最多尝试一次自有 Gateway 重启，但不会在其他 Agent 仍准备中时重启。其他失败保留具体诊断，外部管理的 Gateway 不会被自动重启。旧版 Gateway 兼容、离线模型配置、迁移处理和升级备份保持不变。

Agent 通过 OpenClaw 现有的 `exec` 工具调用内置原生 CUA CLI，再通过支持图片的 `read` 工具查看截图文件。此路径不再使用 ClawX 的 `computer` 工具、OpenClaw 插件或 MCP 代理。在受支持平台上可使用固定版本 CLI 的完整原生能力，包括窗口、辅助功能元素（AX）、菜单、浏览器操作和 `verify_state`，不再受 ClawX 自定义操作子集限制。主显示器截图、移动、点击、拖动、滚动、文本输入、组合键和有限时长等待继续可用；具体命令仍受平台、应用和系统权限限制。

macOS 管理页只读显示**辅助功能**和**屏幕录制**状态。启动、激活和启用开关均不会请求权限；需先启用功能，再明确点击**请求权限**。请求不保证系统再次弹窗；如果权限仍未授予，页面会显示操作指引，而不是静默返回原状态。请在系统设置 > 隐私与安全性中检查辅助功能和屏幕与系统音频录制（旧版 macOS 为屏幕录制）。以系统实际列出的应用为准：安装版通常是 ClawX，开发环境可能归属于启动它的终端或 IDE，例如 Ghostty 或 VS Code。修改授权后请重启 ClawX，必要时也重启启动它的应用。屏幕权限检查无法区分从未请求与此前拒绝。关闭功能不会撤销系统授权。权限或驱动缺失时驱动不可用，但不阻止聊天或 Gateway 启动。

内置 **computer-use** Skill 保留 `/computer-use` 选择器命令，基于 [CUA 0.37.0 随附的官方 Skill](https://github.com/trycua/cua/tree/2d2f99228d4d2508dc6fcc84c176b296e146714a/libs/cua-driver/rust/Skills/cua-driver)，来源固定为标签 `cua-driver-rs-v0.37.0`、提交 `2d2f99228d4d2508dc6fcc84c176b296e146714a`，而非持续变化的上游 `main`。MIT 许可的文档和许可证离线随包分发，附有简短的 ClawX 入口说明，涵盖 Main 端点、权限、会话和图片处理。适合的任务采用有界 `run_steps` / `run_script` 流程，并验证结果，不重放完成状态不明的输入。当前逐次 CLI 集成不支持录制，因为录制停止和状态查询需要持有录制的持续连接。

**ClawX 完全管理 `~/.openclaw/skills/computer-use` 目录。** 每次启动都会将与当前内置包不同的同名安装整体替换为内置内容，包括覆盖用户修改、移除额外文件和目录；内容一致时不做改动。自定义版本必须使用其他 Skill 名称和目录。其他名称的 Skill 和设置（包括 Computer Use 启用偏好）保持不变。替换先在暂存位置完成复制，并保留发布失败时的回滚；同名符号链接只替换链接本身，不跟随或删除其外部目标。比较以当前内置包为准，不维护历史安装哈希，也不改变官方 CUA 0.37.0 文档字节或来源校验。选择 Skill 不会启用服务或授予系统权限。详见 [Skill 来源与集成](harness/reference/computer-use-skill.md)。

截图文件位于当前本机 Agent 工作区中由任务管理的目录，但读取图片供模型分析时，内容可能发送给模型提供商。请避免截取敏感窗口。此功能要求本机执行、工作区访问及模型/提供商图片支持；沙箱或远程上下文不兼容时应报告限制，不得放宽全局 shell 审批或另启驱动。Skill 指导不是 shell 沙箱或全局操作锁。取消 `exec` 无法撤销已被接受的原生操作，也不保证原生紧急停止。驱动重启或完成状态未知时，应重新发现端点并观察当前状态，再决定后续操作，不要盲目重放输入。涉及重大影响或对外操作时需确认。

> Web search 说明：ClawX 会在 Agent 和 Gateway 两层策略中禁用 OpenClaw 的通用 `web_search` 工具。
> 这也包括 Moonshot（Kimi）搜索；受管浏览器自动化和 `web_fetch` 仍然可用。
>
> 内部工具说明：ClawX 还会在两层策略中对 Agent 禁用 `gateway`、`nodes`、`create_goal`、`get_goal` 和 `update_goal`。ClawX 应用自身的 Gateway RPC 不受影响，消息、会话编排和 Agent 发现工具仍然可用。

### 代理设置

ClawX 内置了代理设置，适用于需要通过本地代理客户端访问外网的场景，包括 Electron 本身、OpenClaw Gateway，以及 Telegram 这类频道的联网请求。

打开 **设置 → 网关 → 代理**，配置以下内容：

- **代理服务器**：所有请求默认使用的代理，填写例如 `http://127.0.0.1:7890`
- **绕过规则**：需要直连的主机，使用分号、逗号或换行分隔
- 在 **开发者模式** 下，还可以单独覆盖：HTTP 代理、HTTPS 代理、ALL_PROXY / SOCKS

> 开发者模式覆盖项、Telegram 代理同步与 **OpenClaw Doctor** 等详细行为说明，请参阅 [docs/zh-CN/proxy-settings.md](docs/zh-CN/proxy-settings.md)。

## 系统架构

ClawX 采用 **双进程 + Host API 统一接入架构**：React 渲染进程只通过统一的 host-api/api-client 抽象与后端交互，协议选择、Gateway 生命周期与 ACP Chat stdio bridge 全部由 Electron 主进程统一管理。

- **进程模型**：Electron 主进程负责窗口、网关进程监控、系统集成与自动更新；OpenClaw Gateway 作为独立运行时进程提供 AI 编排、频道和技能能力；渲染层不直接访问本地端点。
- **删除助手**：Gateway 运行中由 Main 调用 OpenClaw 原生 `agents.delete`，成功后清理 ClawX 管理的状态和工作目录，保留外部或共享目录。原生删除失败时不会绕过检查直接改写配置；Gateway 停止时仍支持离线删除。
- **本机 Computer Use**：Electron Main 保留 `EmbeddedCuaDriverHost`、原生 SDK 加载、权限检查和 daemon 监督。`CLAWX_CUA_CONNECTION_FILE` 指向私有描述符 `{ v: 2, generation, driverVersion, binaryPath, socketPath }`。OpenClaw 现有的 `exec` 使用描述符中的内置程序绝对路径及显式 socket 调用 CLI，`read` 向模型提供截图。整个流程不使用自定义插件、MCP 代理、node host、配对或运行时下载。
- **配置交付**：Gateway 运行时由 Main 使用 `config.get` / `config.set`，停止或启动中则更新解析后的 JSON5 配置；普通 Provider/Agent/Skill/模型修改不会替换进程，凭据通过 `secrets.reload` 热更新。如果 Gateway 在保存时检测到配置文件标识变化并确认已回滚，ClawX 会重新读取配置并重试一次。连续三分钟没有已验证的 Gateway 活动后，ClawX 会验证核心 RPC，并且只重启其自身拥有且不可用的 Gateway 进程；外部管理的 Gateway 保留给用户手动恢复。 同时读取配置的调用会共用一个请求，Gateway 无响应时只需等待同一次超时。问题现场日志会单独记录频道状态 RPC 的耗时，并标明哪次自动重启由存活检查失败触发。
- **ACP Chat**：Chat UI 基于 ACP ([Agent Client Protocol](https://agentclientprotocol.com)) 与 OpenClaw 交互，从而在高速迭代的 OpenClaw 前找到相对稳定的聊天协议面。ACP 走 Main 持有的 stdio bridge，支持配置热重载后的历史回放认证、跨页面持续流式输出，以及由 Main 验证和加载的媒体/附件/文件活动（Changes）展示。通过原生拖拽或文件选择器添加的文件直接引用其规范化源路径，不再创建 ClawX 暂存副本；有路径的图片会继续作为 ACP 资源链接传递，不会再被 OpenClaw 重新写入 `media/inbound`，因此源文件后续发生修改、移动或删除时会影响附件。粘贴项的文件名与系统剪贴板一致时，同样按实时源路径引用，源文件随后的修改、移动或删除也会影响附件。截图和其他没有稳定路径的字节附件仍使用受保护的临时暂存和内联图片传输。当 ACP 遗漏资源块时，经 OpenClaw internal-UI message 工具确认交付的生成文件（包括 Excel 工作簿）会恢复为附件卡片。已确认接收的请求最多等待 Main 计算出的 8 分钟重启预算；未确认请求保留 5 秒断线期限。重连时，即使会话列表暂时缺项，界面也会保留正在执行的对话。当受保护的 Gateway 重启中断已接收的对话轮次时，补丁后的 OpenClaw 运行时会将恢复 run 显式关联到原 ACP prompt，使后续文本和工具活动继续进入同一个内存轮次；之后的历史回放也会以原生 ACP 更新恢复持久化的工具边界。如果最终答复持久化后再次重启导致终态通知丢失，按 run 和会话范围执行的结算会结束 pending prompt，避免 Chat 一直显示执行中。 Chat 回复中的显式本地文件链接可在点击后打开受会话校验的文件预览或系统应用，支持工作空间以外的文件；文件不可用时会显示提示。 工具卡片用本地化名称和图标展示加载技能、编辑文件、执行代码等常用操作。 重新进入对话时，ACP 适配器还会把较新的离线完成消息从原生历史补回自身账本，后续继续聊天或重新加载时仍可显示，并避免重复。 手动和自动上下文压缩也会通过 ACP 展示生命周期，包括当前对话在外部触发的压缩。 历史回放会隐藏运行时内部续接、后台命令通知和定时运行控制提示，并保留正常显示的助手回复与工具结果；附件恢复和轮次计时也遵循相同的可见性规则。工具调用前后的多段回复按原顺序显示，结束时不会把整轮汇总再次追加。
- **对话重连**：Gateway 重启后，新消息会等待 ACP 自身连接恢复，默认最多等待 60 秒，期间可以取消。错误提示会显示经过脱敏的具体原因和协议错误码。
- 发送失败时，只要应用仍开着，提示词就会保留在原对话中，并显示红色感叹号。如果企业服务要求重新登录，登录后回到原对话，点击**重试发送**即可。
- **设计原则**：前端调用单一入口、Main 掌控传输策略、优雅恢复（重连/超时/退避）、安全存储与 CORS 安全。

> 完整架构说明（进程图、配置协调、ACP 文件活动语义与 Gateway 排障）请参阅 [docs/zh-CN/architecture.md](docs/zh-CN/architecture.md)。

## 开发指南

### 前置要求

- **Node.js**：24.16.0+（Node 24 LTS）或 26.1.0+（推荐 Node 26）；不支持 Node 22 / 23 / 25
- **包管理器**：pnpm 9+
- **Linux（Ubuntu/Debian）**：运行 Electron 前需先安装系统库，见 [docs/zh-CN/development.md](docs/zh-CN/development.md)

### 常用命令

```bash
pnpm run init        # 初始化开发环境（安装依赖并下载捆绑运行时）
pnpm dev             # 以热重载模式启动
pnpm lint            # ESLint 检查
pnpm typecheck       # TypeScript 类型检查
pnpm test            # 单元测试
pnpm run test:e2e    # Electron E2E 冒烟测试
pnpm build           # 完整生产构建
pnpm package         # 为当前平台打包（可用 :mac / :win / :linux 后缀）
```

`pnpm-workspace.yaml` 已允许 Electron 的安装脚本准备桌面运行时。若已有依赖出现 `Electron failed to install correctly`，执行 `pnpm rebuild electron` 后重试 `pnpm dev`。

开发模式的文件监听会跳过生成的 `build/`、`release/`、`dist-electron/`、`artifacts/` 和 `playwright-report/` 目录，避免运行时打包产物拖慢编译，尤其是在 Windows 上。源码和链接的扩展仍支持热重载。

使用 `pnpm dev` 时，页面翻译的修改通过渲染进程热更新，不会重启 Electron 或 Gateway；原生菜单翻译独立维护，修改时仍可能重新构建主进程。

> 项目结构、技术栈、完整命令列表、E2E 并行策略、性能诊断与通信回归检查等细节，请参阅 [docs/zh-CN/development.md](docs/zh-CN/development.md)。

## 参与贡献

我们欢迎社区的各种贡献！无论是修复 Bug、开发新功能、改进文档还是翻译——每一份贡献都让 ClawX 变得更好。

### 如何贡献

1. **Fork** 本仓库
2. **创建** 功能分支（`git checkout -b feature/amazing-feature`），进行开发
3. **提交** 清晰描述的变更，**推送** 到你的分支，并**创建** Pull Request

### 贡献规范

- 修改 UI 前阅读 [DESIGN.md](DESIGN.md)，遵守项目统一的排版、布局与共享组件规范。
- 遵循现有代码风格（ESLint + Prettier）
- 为新功能编写测试
- 按需更新文档
- 保持提交原子化且描述清晰


## 致谢

ClawX 构建于以下优秀的开源项目之上：

- [OpenClaw](https://github.com/OpenClaw) – AI 智能体运行时
- [LobsterAI](https://github.com/netease-youdao/lobsterai) – Gateway 存活信号与恢复设计的灵感来源
- [Electron](https://www.electronjs.org/) – 跨平台桌面框架
- [React](https://react.dev/) – UI 组件库
- [shadcn/ui](https://ui.shadcn.com/) – 精美设计的组件库
- [Zustand](https://github.com/pmndrs/zustand) – 轻量级状态管理
- [LobeHub Icons](https://lobehub.com/zh/icons) – 聊天模型选择器使用的模型图标


## 社区

加入我们的社区，与其他用户交流、获取帮助、分享你的使用体验。

| 企业微信 | 飞书群组 | Discord |
| :---: | :---: | :---: |
| <img src="src/assets/community/wecom-qr.png" width="150" alt="企业微信二维码" /> | <img src="src/assets/community/feishu-qr.png" width="150" alt="飞书二维码" /> | <img src="src/assets/community/20260212-185822.png" width="150" alt="Discord 二维码" /> |

### ClawX 合作伙伴计划 🚀

我们正在启动 ClawX 合作伙伴计划，寻找能够帮助我们将 ClawX 介绍给更多客户的合作伙伴，尤其是那些有定制化 AI 智能体或自动化需求的客户。

合作伙伴负责帮助我们连接潜在用户和项目，ClawX 团队则提供完整的技术支持、定制开发与集成服务。如果你服务的客户对 AI 工具或自动化方案感兴趣，欢迎与我们合作。

欢迎私信我们，或发送邮件至 [public@valuecell.ai](mailto:public@valuecell.ai) 了解更多。


## Stars 历史

<p align="center">
  <img src="https://star-history.dera.page/svg?repos=ValueCell-ai/ClawX&type=Date" alt="Stars 历史图表" />
</p>


## 许可证

ClawX 基于 [MIT 许可证](LICENSE) 发布。你可以自由地使用、修改和分发本软件。

<hr>


<p align="center">
  <sub>由 ValueCell 团队用 ❤️ 打造</sub>
</p>

模型配置的三个页签统一图标、表单控件与卡片样式。用量图表默认按时间展示，并补齐零用量时段。悬停或聚焦时段可查看精确用量，左右方向键可切换时段。按模型查看时展示模型图标和实际比例的条形图。窄窗口下，明细表保留输出、总量和费用。开发者模式下，点击带下划线的输出数值可查看记录中的输出内容。完整的 Token 拆分可按需展开。
