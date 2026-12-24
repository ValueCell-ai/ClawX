<p align="center">
  <img src="src/assets/logo.svg" height="56" align="center" alt="" />&emsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/clawx-wordmark-dark.svg" />
    <img src="src/assets/brand/clawx-wordmark.png" width="152" align="center" alt="ClawX" />
  </picture>
</p>
<h3 align="center">让 🦀 OpenClaw 成为你的桌面 AI 助手</h3>

<p align="center">
  在电脑上处理文件、安排定时任务，出门后也能通过微信、飞书等应用交办工作、接收结果。
</p>

<p align="center">
  <a href="https://github.com/ValueCell-ai/ClawX/releases/latest"><strong>下载 ClawX</strong></a> ·
  <a href="docs/zh-CN/features.md">使用指南</a> ·
  <a href="#社区与贡献">加入社区</a> ·
  <a href="https://github.com/ValueCell-ai/ClawX/issues">反馈问题</a>
</p>

<p align="center">
  <a href="https://github.com/ValueCell-ai/ClawX/releases"><img src="https://img.shields.io/github/downloads/ValueCell-ai/ClawX/total?color=027DEB" alt="累计下载量" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT 许可证" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文 · <a href="README.ja-JP.md">日本語</a> · <a href="README.ru-RU.md">Русский</a>
</p>

![在 ClawX 中核对出差票据、去重并生成 Excel 报销单](resources/screenshot/zh/chat.png)

<a name="快速开始"></a>

## 快速开始

ClawX 内置 [OpenClaw](https://github.com/openclaw/openclaw)，无需另行安装，也不用打开终端。已有 OpenClaw 数据的用户，请先阅读[升级与恢复指南](docs/zh-CN/upgrade.md)。

1. 打开[最新版下载页](https://github.com/ValueCell-ai/ClawX/releases/latest)，在 **Assets** 中找到适合你电脑的安装包。

   | 电脑 | 文件名以此结尾 |
   | --- | --- |
   | Mac（Apple 芯片） | `mac-arm64.dmg` |
   | Mac（Intel 芯片） | `mac-x64.dmg` |
   | Windows（x64） | `win-x64.exe` |

2. 安装并打开 ClawX，选择「配置模型」接入模型服务。还没选好模型？点击「先看看」，之后可以在「AI 模型」里配置。
3. 配好模型后，点击「新任务」，选择工作文件夹。可以先试试「列出这个文件夹里最近一周修改过的文档，按日期分组」。

## 截图预览

<table>
  <tr>
    <td width="50%" align="center"><img src="resources/screenshot/zh/skills.png" alt="管理文档、表格和演示文稿等技能"><br><em>技能</em></td>
    <td width="50%" align="center"><img src="resources/screenshot/zh/agents.png" alt="为不同助手配置模型、工作目录和消息入口"><br><em>助手</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/zh/cron.png" alt="安排每日早报和每周项目简报"><br><em>定时任务</em></td>
    <td align="center"><img src="resources/screenshot/zh/channels.png" alt="将微信、飞书等应用接入不同助手"><br><em>消息遥控</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/zh/models.png" alt="管理模型服务和可用的对话模型"><br><em>AI 模型</em></td>
    <td align="center"><img src="resources/screenshot/zh/computer-use.png" alt="查看电脑操作的运行状态和 macOS 辅助功能、屏幕录制权限"><br><em>电脑操作</em></td>
  </tr>
</table>

## 用 ClawX 做什么？

- 📂 **处理文件**　把文档、表格或 PDF 拖进对话，让助手提取信息、核对数据、制作演示文稿。生成的 Word 和 PowerPoint 文件可以直接在对话旁预览。
- 🤖 **创建专属助手**　给研究搭档和写作助手分别设置工作方式、默认模型和工作空间，随时查看各自的记忆。
- 📱 **从手机交办任务**　接入微信、飞书、钉钉或 Telegram，把不同账号的消息交给指定助手处理。出门前记得让电脑保持唤醒，确保本地服务运行。
- ⏰ **安排定时任务**　让助手按计划执行一次或定期运行，把结果留在 ClawX，或发到指定会话。
- 🧩 **扩展技能**　在输入框里键入 `/` 选择技能，也可以把常用的工作步骤做成自己的技能。
- 🧠 **切换模型**　接入 OpenAI、Anthropic、DeepSeek 等服务，按任务选择模型、调整思考强度，查看用量和费用估算。开启开发者工具后，还能配置语音转写和图像生成。
- 🖥️ **操作电脑**　在支持的设备上，授权助手查看屏幕、点击菜单、操作应用。详见[电脑操作](docs/zh-CN/features.md#电脑操作)。

## 试试这些任务

**出差报销** · 选择存放车票和发票的文件夹。

> 按出行日期整理这个文件夹里的票据，做一份 Excel 报销清单。票号相同的只计一次，在另一张表里列出重复文件，原件都保留。

**核对合同** · 把两个版本的合同拖进对话。

> 对照这两份合同，找出付款时间、交付范围和违约责任的变化。用表格列出修改前后的原文，标上条款编号，方便我逐条核对。

**每周跟进** · 在「定时任务」里设为每周五 16:00 运行，将结果发到已连接的飞书会话。

> 从「会议纪要」文件夹里找出本周的记录，按负责人列出未完成的事项。没有写明截止日期的，单独列在「下周要确认」里。

## 数据与权限

OpenClaw 在你的电脑上运行。使用云端模型时，任务指令、相关文件内容和截图可能会发送给所选的模型服务商。接入消息应用后，发往该应用的内容也会经过对应平台。

助手可以修改文件。建议先用副本试跑重要任务。电脑操作默认关闭，启用前请确认屏幕上没有敏感信息。

## 文档与开发

[使用指南](docs/zh-CN/features.md) · [网络代理](docs/zh-CN/proxy-settings.md) · [升级与恢复](docs/zh-CN/upgrade.md) · [开发指南](docs/zh-CN/development.md) · [系统架构](docs/zh-CN/architecture.md) · [设计规范](DESIGN.md)

从源码运行前，请按[开发指南](docs/zh-CN/development.md#前置要求)准备 Node.js 和 pnpm。

```bash
git clone https://github.com/ValueCell-ai/ClawX.git
cd ClawX
pnpm run init
pnpm dev
```

<a name="社区与贡献"></a>

## 社区与贡献

欢迎在 [GitHub Issues](https://github.com/ValueCell-ai/ClawX/issues) 反馈问题，提交 [Pull Request](https://github.com/ValueCell-ai/ClawX/pulls)，或加入 [Discord](https://discord.com/invite/84Kex3GGAh) 和中文社区。

| 企业微信 | 飞书群组 | Discord |
| :---: | :---: | :---: |
| <img src="src/assets/community/wecom-qr.png" width="150" alt="企业微信二维码" /> | <img src="src/assets/community/feishu-qr.png" width="150" alt="飞书二维码" /> | <img src="src/assets/community/20260212-185822.png" width="150" alt="Discord 二维码" /> |

如需专属技术支持、部署指导、定制开发或洽谈合作，请联系 [public@valuecell.ai](mailto:public@valuecell.ai)。

## 致谢

感谢以下开源项目，也感谢每一位参与开发和反馈的贡献者。

- [OpenClaw](https://github.com/openclaw/openclaw) 为 ClawX 提供智能体运行时。
- [LobsterAI](https://github.com/netease-youdao/lobsterai) 启发了我们对 Gateway 存活检测和故障恢复的设计。
- [Electron](https://www.electronjs.org/) 让 ClawX 能在多个桌面平台上运行。
- [React](https://react.dev/) 和 [shadcn/ui](https://ui.shadcn.com/) 用于构建界面，[Zustand](https://github.com/pmndrs/zustand) 负责状态管理。
- [LobeHub Icons](https://lobehub.com/zh/icons) 提供了模型选择器中的图标。

## Stars 历史

<p align="center">
  <img src="https://star-history.dera.page/svg?repos=ValueCell-ai/ClawX&type=Date" alt="Stars 历史图表" />
</p>

## 许可证

ClawX 由 ValueCell 团队开发，基于 [MIT 许可证](LICENSE) 发布。
