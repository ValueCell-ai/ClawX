<p align="center">
  <img src="src/assets/logo.svg" height="56" align="center" alt="" />&emsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/clawx-wordmark-dark.svg" />
    <img src="src/assets/brand/clawx-wordmark.png" width="152" align="center" alt="ClawX" />
  </picture>
</p>

<h1 align="center">Превратите 🦀 OpenClaw в ИИ-помощника для компьютера</h1>

<p align="center">
  Работайте с файлами и планируйте задачи на компьютере. Вдали от компьютера отправляйте задания и получайте результаты через Telegram, WeChat, Feishu и другие мессенджеры.
</p>

<p align="center">
  <a href="https://github.com/ValueCell-ai/ClawX/releases/latest"><strong>Скачать ClawX</strong></a> ·
  <a href="docs/ru-RU/features.md">Руководство пользователя</a> ·
  <a href="#сообщество">Сообщество</a> ·
  <a href="https://github.com/ValueCell-ai/ClawX/issues">Сообщить о проблеме</a>
</p>

<p align="center">
  <a href="https://github.com/ValueCell-ai/ClawX/releases"><img src="https://img.shields.io/github/downloads/ValueCell-ai/ClawX/total?color=027DEB" alt="Всего загрузок" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="Лицензия MIT" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja-JP.md">日本語</a> · Русский
</p>

<a name="быстрый-старт"></a>

## 🚀 Быстрый старт

[OpenClaw](https://github.com/openclaw/openclaw) уже входит в состав ClawX. Устанавливать его отдельно или открывать терминал не придётся. Если вы уже пользуетесь OpenClaw, сначала прочитайте [руководство по обновлению и восстановлению](docs/ru-RU/upgrade.md).

1. Откройте [последний выпуск](https://github.com/ValueCell-ai/ClawX/releases/latest) и найдите подходящий установщик в разделе **Assets**.

   | Компьютер | Окончание имени файла |
   | --- | --- |
   | Mac с чипом Apple | `mac-arm64.dmg` |
   | Mac с процессором Intel | `mac-x64.dmg` |
   | Windows (x64) | `win-x64.exe` |

2. Установите и запустите ClawX. Нажмите «Настроить модель», чтобы подключить провайдера. Если вы ещё не выбрали модель, нажмите «Осмотреться». Подключить её можно позже в разделе «Модели ИИ».
3. После настройки модели нажмите «Новая задача» и выберите рабочую папку. Для начала отправьте сообщение «Найди в этой папке документы, изменённые за последние семь дней, и сгруппируй их по датам».

## 📸 Скриншоты

<table>
  <tr>
    <td align="center"><img src="resources/screenshot/ru/chat.png" alt="Chat"><br><em>Чат</em></td>
    <td align="center"><img src="resources/screenshot/ru/cron.png" alt="Cron"><br><em>Запланированные задачи</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/ru/skills.png" alt="Skills"><br><em>Навыки</em></td>
    <td align="center"><img src="resources/screenshot/ru/channels.png" alt="Channels"><br><em>Каналы</em></td>
  </tr>
  <tr>
    <td align="center"><img src="resources/screenshot/ru/models.png" alt="Models"><br><em>Модели</em></td>
    <td align="center"><img src="resources/screenshot/ru/settings.png" alt="Settings"><br><em>Настройки</em></td>
  </tr>
</table>

## ✨ Что умеет ClawX?

- 📂 **Работать с файлами.** Перетащите документы, таблицы или PDF в чат и попросите извлечь данные, сверить цифры или подготовить презентацию. Файлы Word и PowerPoint можно просмотреть рядом с чатом.
- 🤖 **Создавать помощников для разных задач.** Задайте отдельные инструкции, модели по умолчанию и рабочие области для исследователя и редактора. Вы можете посмотреть, что помнит каждый из них.
- 📱 **Принимать задания с телефона.** Подключите Telegram, WeChat, Feishu или DingTalk и назначьте помощника для каждой учётной записи. Оставьте локальную службу включённой и убедитесь, что компьютер не перейдёт в спящий режим.
- ⏰ **Выполнять задачи по расписанию.** Настройте разовый или регулярный запуск. Результат можно оставить в ClawX или отправить в выбранный чат.
- 🧩 **Использовать навыки.** Введите `/` в поле сообщения, чтобы выбрать навык. Повторяющиеся действия можно оформить в собственный навык.
- 🧠 **Переключать модели.** Подключите OpenAI, Anthropic, DeepSeek или другого провайдера. Выбирайте модель и глубину рассуждений для каждой задачи, следите за расходом токенов и примерной стоимостью. Включите «Инструменты разработчика», чтобы настроить распознавание речи и генерацию изображений.
- 🖥️ **Управлять компьютером.** На поддерживаемых устройствах можно разрешить помощнику видеть экран, выбирать пункты меню и работать с приложениями. Подробнее в разделе [«Управление компьютером»](docs/ru-RU/features.md#управление-компьютером).

## 💡 Попробуйте эти задачи

🧾 **Отчёт о командировке** · Выберите папку с билетами и чеками.

> Составь в Excel отчёт о расходах по датам поездок. Каждый номер билета учитывай один раз. Вынеси список дубликатов на отдельный лист, а исходные файлы оставь без изменений.

🔍 **Сравнение договоров** · Перетащите обе версии договора в чат.

> Найди изменения в сроках оплаты, объёме поставки и ответственности за нарушение договора. Составь таблицу с номерами пунктов и приведи рядом старую и новую формулировки, чтобы я мог проверить каждое изменение.

📅 **Еженедельная сводка** · В разделе «Расписание» настройте запуск по пятницам в 16:00 и отправку результата в подключённый чат Feishu.

> Найди записи за эту неделю в папке «Протоколы встреч». Сгруппируй незавершённые задачи по исполнителям. Задачи без срока вынеси в раздел «Уточнить на следующей неделе».

## 🔐 Данные и разрешения

OpenClaw работает на вашем компьютере. При использовании облачной модели инструкции, содержимое файлов, нужных для задачи, и снимки экрана могут передаваться выбранному провайдеру. Сообщения, которые вы отправляете в подключённый мессенджер, также проходят через его серверы.

Помощники могут изменять файлы. Сначала попробуйте выполнить важную задачу на копиях. Управление компьютером по умолчанию отключено. Прежде чем включать его, скройте с экрана конфиденциальные данные.

## 📚 Документация и разработка

[Руководство пользователя](docs/ru-RU/features.md) · [Сетевой прокси](docs/ru-RU/proxy-settings.md) · [Обновление и восстановление](docs/ru-RU/upgrade.md) · [Руководство разработчика](docs/ru-RU/development.md) · [Архитектура](docs/ru-RU/architecture.md) · [Правила дизайна](DESIGN.md)

Перед запуском из исходного кода установите Node.js и pnpm по [инструкции для разработчиков](docs/ru-RU/development.md#требования).

```bash
git clone https://github.com/ValueCell-ai/ClawX.git
cd ClawX
pnpm run init
pnpm dev
```

<a name="сообщество"></a>

## 🤝 Сообщество и участие в проекте

[Сообщайте о проблемах](https://github.com/ValueCell-ai/ClawX/issues), [предлагайте изменения](https://github.com/ValueCell-ai/ClawX/pulls) и присоединяйтесь к нам в [Discord](https://discord.com/invite/84Kex3GGAh) или в китайскоязычных группах.

| WeCom | Feishu | Discord |
| :---: | :---: | :---: |
| <img src="src/assets/community/wecom-qr.png" width="150" alt="QR-код WeCom" /> | <img src="src/assets/community/feishu-qr.png" width="150" alt="QR-код Feishu" /> | <img src="src/assets/community/20260212-185822.png" width="150" alt="QR-код Discord" /> |

По вопросам корпоративной поддержки, разработки на заказ и сотрудничества пишите на [public@valuecell.ai](mailto:public@valuecell.ai).

## 🙏 Благодарности

Спасибо всем, кто пишет код, переводит интерфейс и делится отзывами, а также участникам проектов с открытым исходным кодом, которые помогли создать ClawX.

- [OpenClaw](https://github.com/openclaw/openclaw) предоставляет среду выполнения агентов.
- Из [LobsterAI](https://github.com/netease-youdao/lobsterai) мы почерпнули идеи для проверки доступности Gateway и восстановления после сбоев.
- Благодаря [Electron](https://www.electronjs.org/) приложение работает на разных операционных системах.
- Для создания интерфейса мы используем [React](https://react.dev/) и [shadcn/ui](https://ui.shadcn.com/), а для управления состоянием — [Zustand](https://github.com/pmndrs/zustand).
- Значки в меню выбора модели взяты из [LobeHub Icons](https://lobehub.com/icons).

## ⭐ История звёзд

<p align="center">
  <img src="https://star-history.dera.page/svg?repos=ValueCell-ai/ClawX&type=Date" alt="Star History Chart" />
</p>

## 📄 Лицензия

ClawX разработан командой ValueCell и распространяется по [лицензии MIT](LICENSE).
