<p align="center">
  <img src="src/assets/logo.svg" height="56" align="center" alt="" />&emsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/clawx-wordmark-dark.svg" />
    <img src="src/assets/brand/clawx-wordmark.png" width="152" align="center" alt="ClawX" />
  </picture>
</p>
<h3 align="center">🦀 OpenClaw をデスクトップの AI アシスタントに</h3>

<p align="center">
  パソコンでファイルを整理したり、タスクを予約したり。外出先からも WeChat や Feishu、Telegram などで仕事を頼み、結果を受け取れます。
</p>

<p align="center">
  <a href="https://github.com/ValueCell-ai/ClawX/releases/latest"><strong>ClawX をダウンロード</strong></a> ·
  <a href="docs/ja-JP/features.md">使い方</a> ·
  <a href="#コミュニティ">コミュニティに参加</a> ·
  <a href="https://github.com/ValueCell-ai/ClawX/issues">不具合を報告</a>
</p>

<p align="center">
  <a href="https://github.com/ValueCell-ai/ClawX/releases"><img src="https://img.shields.io/github/downloads/ValueCell-ai/ClawX/total?color=027DEB" alt="累計ダウンロード数" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT ライセンス" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · 日本語 · <a href="README.ru-RU.md">Русский</a>
</p>

![大阪出張の領収書から重複を除き、Excel で出張精算書を作成](resources/screenshot/jp/chat.png)

<a name="はじめに"></a>

## はじめに

ClawX には [OpenClaw](https://github.com/openclaw/openclaw) が含まれているので、別途インストールしたり、ターミナルを開いたりする必要はありません。すでに OpenClaw をお使いの方は、先に[アップグレードと復元](docs/ja-JP/upgrade.md)をご覧ください。

1. [最新リリース](https://github.com/ValueCell-ai/ClawX/releases/latest)の **Assets** から、お使いのパソコンに合ったインストーラーをダウンロードします。

   | パソコン | ファイル名の末尾 |
   | --- | --- |
   | Mac（Apple シリコン） | `mac-arm64.dmg` |
   | Mac（Intel プロセッサ） | `mac-x64.dmg` |
   | Windows（x64） | `win-x64.exe` |

2. ClawX をインストールして起動し、「モデルを設定」からモデルの提供元に接続します。まだ決めていない場合は「まずは見てみる」を選び、後から「AI モデル」で設定できます。
3. モデルの設定が済んだら、「新しいタスク」で作業フォルダーを選びます。「このフォルダーで過去 7 日間に更新された文書を、日付ごとに一覧にして」と頼んでみましょう。

## スクリーンショット

<table>
  <tr>
    <td width="50%" align="center"><img src="resources/screenshot/jp/skills.png" alt="文書作成、表計算、スライド作成などのスキルを管理"><br><em>スキル</em></td>
    <td width="50%" align="center"><img src="resources/screenshot/jp/agents.png" alt="アシスタントごとにモデル、作業ディレクトリ、メッセージの受信先を設定"><br><em>アシスタント</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/jp/cron.png" alt="毎朝の AI ニュースや週次レポートの作成を予約"><br><em>定期タスク</em></td>
    <td align="center"><img src="resources/screenshot/jp/channels.png" alt="メッセージアプリのアカウントごとに担当アシスタントを指定"><br><em>メッセージ遠隔操作</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/jp/models.png" alt="モデルの提供元と利用できるチャットモデルを管理"><br><em>AI モデル</em></td>
    <td align="center"><img src="resources/screenshot/jp/computer-use.png" alt="ドライバーの稼働状況と macOS のアクセシビリティおよび画面収録の権限を確認"><br><em>コンピューター操作</em></td>
  </tr>
</table>

## ClawX でできること

- 📂 **ファイルを扱う**　文書や表計算ファイル、PDF をチャットにドラッグして、情報の抽出や数値の照合、スライドの作成を頼めます。作成した Word や PowerPoint のファイルはチャットの横で確認できます。
- 🤖 **専用のアシスタントを作る**　調査用と執筆用で、作業の進め方や既定のモデル、ワークスペースを分けられます。それぞれが記憶している内容も確認できます。
- 📱 **スマートフォンから仕事を頼む**　WeChat、Feishu、DingTalk、Telegram などを接続し、アカウントごとに担当を決められます。外出中もパソコンがスリープしないようにし、ローカルサービスを起動しておいてください。
- ⏰ **タスクを予約する**　指定した日時に一度だけ、または定期的に実行できます。結果は ClawX で確認するか、指定したチャットに送れます。
- 🧩 **スキルを追加する**　チャット欄に `/` と入力すると、スキルを選べます。よく使う作業手順を自分のスキルとしてまとめることもできます。
- 🧠 **モデルを切り替える**　OpenAI、Anthropic、DeepSeek などに接続し、タスクに応じてモデルや推論の強度を変えられます。使用量や概算費用も確認できます。「開発者ツール」を有効にすると、音声入力と画像生成も設定できます。
- 🖥️ **パソコンの操作を任せる**　対応する環境では、画面を見ながらメニューやアプリを操作する権限をアシスタントに与えられます。詳しくは[コンピューター操作](docs/ja-JP/features.md#コンピューター操作)をご覧ください。

## こんなタスクを試してみよう

**出張の経費精算** · 乗車券や領収書を保存したフォルダーを選びます。

> このフォルダーの書類をもとに、出張の経費を利用日順に Excel にまとめて。乗車券番号が同じものは一度だけ計上し、重複したファイルは別シートに一覧にして。元のファイルはそのまま残しておいて。

**契約書の変更点を確認** · 改訂前と改訂後の契約書をチャットにドラッグします。

> 支払期日、納品物の範囲、契約違反時の責任について、変更点を洗い出して。条項番号を付けて、変更前と変更後の原文を左右に並べた表にしてほしい。

**毎週の進捗確認** · 「定期タスク」で毎週金曜日の 16 時に実行し、接続済みの Feishu のチャットに結果を送るよう設定します。

> 「議事録」フォルダーから今週の記録を探して、未完了の作業を担当者ごとにまとめて。期限が書かれていないものは「来週確認すること」に分けておいて。

## データと権限

OpenClaw はお使いのパソコン上で動作します。クラウドモデルを使う場合、指示や関連するファイルの内容、スクリーンショットが選択したモデルの提供元に送信されることがあります。連携先のチャットに送る内容は、そのサービスを経由します。

アシスタントはファイルを変更できます。重要なファイルを扱う場合は、まずコピーでお試しください。コンピューター操作は初期設定でオフです。有効にする前に、画面に機密情報が映っていないことを確認してください。

## ドキュメントと開発

[使い方](docs/ja-JP/features.md) · [ネットワークプロキシ](docs/ja-JP/proxy-settings.md) · [アップグレードと復元](docs/ja-JP/upgrade.md) · [開発ガイド](docs/ja-JP/development.md) · [アーキテクチャ](docs/ja-JP/architecture.md) · [デザインガイドライン](DESIGN.md)

ソースから起動するには、[開発ガイドの前提条件](docs/ja-JP/development.md#前提条件)に従って Node.js と pnpm を準備してください。

```bash
git clone https://github.com/ValueCell-ai/ClawX.git
cd ClawX
pnpm run init
pnpm dev
```

<a name="コミュニティ"></a>

## コミュニティと開発への参加

不具合は [GitHub Issues](https://github.com/ValueCell-ai/ClawX/issues) でご報告ください。[プルリクエスト](https://github.com/ValueCell-ai/ClawX/pulls)も歓迎します。[Discord](https://discord.com/invite/84Kex3GGAh) や中国語のコミュニティにもぜひご参加ください。

| WeCom | Feishu | Discord |
| :---: | :---: | :---: |
| <img src="src/assets/community/wecom-qr.png" width="150" alt="WeCom の QR コード" /> | <img src="src/assets/community/feishu-qr.png" width="150" alt="Feishu の QR コード" /> | <img src="src/assets/community/20260212-185822.png" width="150" alt="Discord の QR コード" /> |

専用サポート、導入支援、受託開発、業務提携については [public@valuecell.ai](mailto:public@valuecell.ai) までお問い合わせください。

## 謝辞

ClawX を支えるオープンソースプロジェクトと、開発やフィードバックにご協力くださる皆さまに感謝します。

- [OpenClaw](https://github.com/openclaw/openclaw) はエージェントの実行環境を提供しています。
- Gateway の死活監視と障害復旧の設計には [LobsterAI](https://github.com/netease-youdao/lobsterai) を参考にしました。
- [Electron](https://www.electronjs.org/) により、複数のデスクトップ環境で ClawX を実行できます。
- 画面の構築には [React](https://react.dev/) と [shadcn/ui](https://ui.shadcn.com/) を、状態管理には [Zustand](https://github.com/pmndrs/zustand) を使っています。
- モデル選択メニューのアイコンには [LobeHub Icons](https://lobehub.com/icons) を使っています。

## スター数の推移

<p align="center">
  <img src="https://star-history.dera.page/svg?repos=ValueCell-ai/ClawX&type=Date" alt="Star History Chart" />
</p>

## ライセンス

ClawX は ValueCell チームが開発し、[MIT ライセンス](LICENSE)で公開しています。
