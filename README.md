<p align="center">
  <img src="src/assets/logo.svg" height="56" align="center" alt="" />&emsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/clawx-wordmark-dark.svg" />
    <img src="src/assets/brand/clawx-wordmark.png" width="152" align="center" alt="ClawX" />
  </picture>
</p>
<h3 align="center">Make 🦀 OpenClaw your desktop AI assistant</h3>

<p align="center">
  Work with files and schedule tasks on your computer. When you’re away, send instructions and get results through WeChat, Feishu, Telegram, and other messaging apps.
</p>

<p align="center">
  <a href="https://github.com/ValueCell-ai/ClawX/releases/latest"><strong>Download ClawX</strong></a> ·
  <a href="docs/en-US/features.md">User guide</a> ·
  <a href="#community">Join the community</a> ·
  <a href="https://github.com/ValueCell-ai/ClawX/issues">Report an issue</a>
</p>

<p align="center">
  <a href="https://github.com/ValueCell-ai/ClawX/releases"><img src="https://img.shields.io/github/downloads/ValueCell-ai/ClawX/total?color=027DEB" alt="Total downloads" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license" /></a>
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja-JP.md">日本語</a> · <a href="README.ru-RU.md">Русский</a>
</p>

![Checking receipts for duplicates and preparing a Boston trip expense report in Excel](resources/screenshot/en/chat.png)

<a name="getting-started"></a>

## Quick start

ClawX comes with [OpenClaw](https://github.com/openclaw/openclaw). You won’t need a separate installation or a terminal. If you already use OpenClaw, read the [upgrade and recovery guide](docs/en-US/upgrade.md) first.

1. Open the [latest release](https://github.com/ValueCell-ai/ClawX/releases/latest) and find your installer under **Assets**.

   | Computer | Filename ends in |
   | --- | --- |
   | Mac with Apple silicon | `mac-arm64.dmg` |
   | Mac with an Intel processor | `mac-x64.dmg` |
   | Windows (x64) | `win-x64.exe` |

2. Install and open ClawX. Choose **Set up a model** to connect a provider. Still deciding? Choose **Explore ClawX** and connect one later under **AI models**.
3. Once your model is ready, select **New task** and choose a folder. Try asking “Which documents in this folder changed in the last seven days? Group them by date.”

## Screenshots

<table>
  <tr>
    <td width="50%" align="center"><img src="resources/screenshot/en/skills.png" alt="Manage skills for documents, spreadsheets and presentations"><br><em>Skills</em></td>
    <td width="50%" align="center"><img src="resources/screenshot/en/agents.png" alt="Choose a model, workspace and messaging apps for each assistant"><br><em>Assistants</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/en/cron.png" alt="Schedule a morning AI briefing and a weekly project update"><br><em>Scheduled tasks</em></td>
    <td align="center"><img src="resources/screenshot/en/channels.png" alt="Assign messaging accounts to assistants"><br><em>Messaging remote</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/en/models.png" alt="Manage model providers and their chat models"><br><em>AI models</em></td>
    <td align="center"><img src="resources/screenshot/en/computer-use.png" alt="Check the driver status and macOS permissions for accessibility and screen recording"><br><em>Computer operation</em></td>
  </tr>
</table>

## What can you do with ClawX?

- 📂 **Work with files.** Drop documents, spreadsheets, or PDFs into a chat to extract information, check figures, or build a presentation. Preview Word and PowerPoint files alongside the conversation.
- 🤖 **Create specialized assistants.** Give your research and writing assistants their own instructions, default models, and workspaces. Review what each one remembers.
- 📱 **Send tasks from your phone.** Connect WeChat, Feishu, DingTalk, or Telegram and assign each account to an assistant. Keep your computer awake and the local service running while you’re away.
- ⏰ **Schedule tasks.** Run a task once or on a recurring schedule. Keep the result in ClawX or send it to a conversation you choose.
- 🧩 **Add skills.** Type `/` in the chat box to pick a skill, or turn a recurring workflow into your own skill.
- 🧠 **Switch models.** Connect providers such as OpenAI, Anthropic, and DeepSeek. Choose a model for each task, adjust reasoning effort, and track usage and estimated costs. Enable **Developer tools** to set up speech-to-text and image generation.
- 🖥️ **Control your computer.** On supported devices, you can let an assistant see the screen, click menus, and use apps. See [Computer operation](docs/en-US/features.md#computer-operation).

## Try these tasks

**Prepare an expense report** · Choose the folder with your tickets and receipts.

> Create an Excel expense report from these files, sorted by travel date. Count each ticket number only once. List duplicates on a separate sheet and leave the originals untouched.

**Compare contracts** · Drop both versions into a chat.

> Compare the payment dates, deliverables, and penalties for breach. Make a table with the old and new wording side by side, including the clause numbers so I can check each change.

**Follow up every week** · In **Cron Tasks**, schedule a run for Fridays at 4 pm and send the result to a connected Feishu chat.

> Read this week’s notes in the “Meeting notes” folder. Group open action items by owner. Put anything without a due date under “Confirm next week.”

## Data and permissions

OpenClaw runs on your computer. If you use a cloud model, your instructions, relevant file contents, and screenshots may be sent to the provider you select. Messages sent to a connected app also pass through that platform.

Assistants can change files. Try important tasks on copies first. Computer control is off by default. Hide sensitive information on your screen before enabling it.

## Documentation and development

[User guide](docs/en-US/features.md) · [Network proxy](docs/en-US/proxy-settings.md) · [Upgrade and recovery](docs/en-US/upgrade.md) · [Development guide](docs/en-US/development.md) · [Architecture](docs/en-US/architecture.md) · [Design guidelines](DESIGN.md)

To run ClawX from source, check the [Node.js and pnpm requirements](docs/en-US/development.md#prerequisites) first.

```bash
git clone https://github.com/ValueCell-ai/ClawX.git
cd ClawX
pnpm run init
pnpm dev
```

<a name="community"></a>

## Community and contributions

Join us on [Discord](https://discord.com/invite/84Kex3GGAh) or in our Chinese-speaking groups. To help improve ClawX, [report an issue](https://github.com/ValueCell-ai/ClawX/issues) or [open a pull request](https://github.com/ValueCell-ai/ClawX/pulls).

| WeCom | Feishu | Discord |
| :---: | :---: | :---: |
| <img src="src/assets/community/wecom-qr.png" width="150" alt="WeCom QR code" /> | <img src="src/assets/community/feishu-qr.png" width="150" alt="Feishu QR code" /> | <img src="src/assets/community/20260212-185822.png" width="150" alt="Discord QR code" /> |

For dedicated support, deployment guidance, custom development, or partnerships, contact [public@valuecell.ai](mailto:public@valuecell.ai).

## Acknowledgments

Thank you to the open source projects behind ClawX and to everyone who contributes code or shares feedback.

- [OpenClaw](https://github.com/openclaw/openclaw) provides the agent runtime.
- [LobsterAI](https://github.com/netease-youdao/lobsterai) inspired how ClawX checks Gateway health and recovers from failures.
- [Electron](https://www.electronjs.org/) powers the cross-platform desktop app.
- [React](https://react.dev/) and [shadcn/ui](https://ui.shadcn.com/) provide the building blocks for the interface. [Zustand](https://github.com/pmndrs/zustand) manages its state.
- [LobeHub Icons](https://lobehub.com/icons) provides the icons in the model picker.

## Star history

<p align="center">
  <img src="https://star-history.dera.page/svg?repos=ValueCell-ai/ClawX&type=Date" alt="Star History Chart" />
</p>

## License

ClawX is developed by the ValueCell team and released under the [MIT License](LICENSE).
