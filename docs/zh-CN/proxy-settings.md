# 网络代理

ClawX 的代理设置用于桌面应用、本地 OpenClaw 服务和 Telegram 等消息应用的网络请求。请先确认本机代理客户端正在运行。

1. 在「设置 → 高级」中开启「开发者工具」。
2. 在「OpenClaw 服务」中打开「网络代理」，填写默认地址。需要时再设置不同协议的代理。
3. 点击「保存代理设置」。Electron 会立即应用新设置，本地服务会自动重启，建议等当前任务结束后再保存。

| 字段 | 填写方式 |
| --- | --- |
| 默认 | 例如 `http://127.0.0.1:7890`。只填写 `host:port` 时使用 HTTP |
| HTTP 代理、HTTPS 代理、ALL_PROXY / SOCKS | 按需覆盖对应协议。留空时沿用默认地址 |
| 绕过规则 | 填写需要直连的主机，使用分号、逗号或换行分隔，例如 `localhost;127.0.0.1` |

## Telegram 仍在用旧代理

启用 Telegram 后，保存时会同步其 OpenClaw 频道代理。关闭 ClawX 代理后，常规重启会保留 Telegram 已有的代理配置。如需一并清除，请在关闭状态下再点击一次「保存代理设置」。

## 检查连接

在「设置 → 高级 → OpenClaw 服务」中查看本地服务状态。已开启开发者工具时，可点击「运行 Doctor」查看 `openclaw doctor --json` 的诊断输出。Windows 安装版使用随包的 `node.exe` 启动 OpenClaw CLI 和 TUI。

[返回使用指南](features.md#设置与排障)
