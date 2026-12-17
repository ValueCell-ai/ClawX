# Upgrade and recovery

Use this guide when moving from ClawX 0.6.1 (OpenClaw `2026.7.1-2`) or a build with OpenClaw `2026.10.5` to a build with `2026.10.10`. New users can skip this guide.

## Before upgrading

1. Keep the installer for your current version. Quit ClawX from the tray and stop other OpenClaw Gateway and Doctor processes.
2. Back up the OpenClaw state directory, usually `~/.openclaw` on macOS or `%USERPROFILE%\.openclaw` on Windows. If you changed its location, back up the actual directory.
3. Back up workspaces, personal skills, browser profiles, and any important files stored elsewhere separately.

> [!IMPORTANT]
> The state directory, snapshot, and recovery files can contain credentials and conversations. Keep them private. Never attach them to a public issue or post them in a group chat.

## First launch after the upgrade

Before writing configuration or credentials, ClawX saves a snapshot under `backups/clawx-openclaw-2026.10.10-pre-migration` in the state directory. It is separate from the `2026.10.5` snapshot. If the backup fails, startup stops. A successful launch leaves the snapshot in place.

The snapshot covers configuration, channel credentials, history, plugin files, media, and configured external agent and session stores. It excludes workspace files and runtime binaries. Keep your own backups and the previous installer until you have verified the upgrade and restarted successfully.

OpenClaw migrates the databases before ClawX syncs credentials. On Windows, Doctor runs with the bundled Node.js. Chat history loads once the databases are ready, even if the desktop has already connected. Let this finish before restarting or editing the same configuration in another client.

If bundled plugins need new permissions, the next launch or manual restart after the first successful startup can take longer. ClawX only accepts capabilities for enabled plugins it ships. Disabled plugins stay disabled. You decide which permissions to grant to plugins you installed yourself.

### What to check

- **Assistants and conversations.** Check the default assistant, workspaces, and models. Open a few existing chats. Explicit model choices and external workspace paths should be preserved.
- **Messaging.** Verify account assignments and try sending and receiving messages. QQ Bot moves to Tencent QQBot 2.0. Feishu keeps your app credentials but switches to the official OpenClaw plugin, which drops the previous calendar, task, user OAuth, spreadsheet, and search tools.
- **Scheduled tasks.** Check schedules, sender accounts, destinations, and models. After credentials are restored, older tasks try to use the original account. Check diagnostics if the account is missing, has changed, or matches multiple entries. If a model disappears, eligible tasks can use configured fallback models with the same provider and account.
- **Skills.** ClawX restores the entire bundled `computer-use` skill directory. Save custom variants under a different name and directory. See [Computer operation](features.md#computer-operation).

## Windows startup errors

ClawX now ships npm and migrates the old image model setting. If you are already on 0.7.0 and see either of the following errors, quit from the tray and make a backup before following the relevant steps.

### Unrecognized `imageGenerationModel`

In `openclaw.json`, look for `agents.defaults.imageGenerationModel`. Check `agents.defaults.mediaModels.image` in the main file and any files referenced by `$include`.

- Keep a valid model where it is defined. If a local `image: null` hides an included model, remove just that null entry.
- If the effective value is still absent or null, copy the complete legacy value to `agents.defaults.mediaModels.image`, including `primary`, `fallbacks`, and `timeoutMs` if present.
- Verify the new setting, then remove `imageGenerationModel` from the file where it was defined. Keep other media settings intact.

### `spawn npm.cmd ENOENT`

Using your usual Windows account, open PowerShell in the directory containing `ClawX.exe` and run `npm.cmd --version`. If it fails, add the Node.js directory containing npm to PATH, reopen PowerShell, and try again. Doctor may need access to the npm registry to install provider plugins.

From that shell, run `.\ClawX.exe` and let automatic repair finish. If startup still fails, enable **Developer tools** under **Settings → Advanced**. In **OpenClaw service**, choose **Run Doctor**. If repairs are needed, choose **Run Doctor Fix** from the adjacent menu and restart the local service.

## Roll back to an earlier version

Back up the current state first. Restoring replaces configuration, databases, and plugins together. It won’t merge new data into the older version or revert workspace files.

1. Quit ClawX and stop every Gateway and Doctor process. On Windows, check the tray and use the original Windows account. Confirm that `snapshot.json` exists in the snapshot directory and matches this guide.
2. Use Node.js 24.x from 24.16.0, or 26.1.0 or later. On Windows you can use the bundled `resources\bin\node.exe`. Keep the new app’s resources together. The helper needs the `openclaw` directory alongside `cli`.
3. Substitute the two paths below. The app resources are usually in `ClawX.app/Contents/Resources` on macOS or `resources` in the Windows installation directory.

   ```sh
   node "<app-resources>/cli/restore-openclaw-upgrade.mjs" "<snapshot-directory>" --confirm-stopped
   ```

4. The helper checks hashes, original paths, the current configuration, and the current, snapshot, and default ports. Port checks cannot detect an offline Doctor process. The helper keeps displaced files and a recovery journal.
5. **Reinstall the matching old ClawX build before opening the app.** Launching the newer version starts migration again. Keep the snapshot and recovery files until you have checked the result.

### If a restore is interrupted

If the current configuration is readable and valid, rerun the same command. The helper undoes the incomplete restore first. A missing, unreadable, or invalid configuration or port blocks recovery.

If the interruption occurred just after the current configuration was moved, stop every related process. Keep `journal.json` under the snapshot’s `recovery` directory and all displaced files. Find the entry for the current configuration in that restore’s journal. **Copy** its `previous` file back to `source`, keeping the original `previous` file. Verify the current configuration and port before retrying. Never substitute the snapshot’s port to bypass a check. If you can’t identify the right file, keep the recovery files and ask for help.

[Restore helper](../../resources/cli/restore-openclaw-upgrade.mjs) · [Migration details](../../harness/reference/openclaw-2026-10-10-upgrade.md) · [Back to ClawX](../../README.md)
