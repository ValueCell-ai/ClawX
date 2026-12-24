# ClawX Proxy Settings

In **Settings → Advanced**, enable **Developer tools**. Open **Network proxy** under **OpenClaw service**. Enter the default proxy address, optional per-protocol addresses, and bypass rules. Wait for active tasks to finish before choosing **Save proxy settings**.

- A bare `host:port` value is treated as an HTTP proxy.
- Empty HTTP, HTTPS, and SOCKS fields inherit the default address.
- Saving proxy settings reapplies Electron networking immediately and restarts the Gateway automatically.
- When Telegram is enabled, ClawX also syncs the proxy to OpenClaw's Telegram channel configuration.
- When the ClawX proxy is disabled, a normal Gateway restart preserves an existing Telegram channel proxy.
- To explicitly clear the Telegram proxy from OpenClaw configuration, disable the proxy and save the proxy settings once.
- To inspect diagnostics, choose **Run Doctor** under **OpenClaw service**. The app shows the result of `openclaw doctor --json`.
- In packaged Windows builds, the bundled `openclaw` CLI/TUI runs through the shipped `node.exe` entry point to keep terminal input behavior stable.
