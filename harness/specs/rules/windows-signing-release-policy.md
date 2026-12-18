---
id: windows-signing-release-policy
title: Shared Windows signing release policy
type: ai-coding-rule
appliesTo:
  - windows-code-signing
requiredProfiles:
  - fast
---

- Select the Windows signing policy from the checked-out `package.json` version.
  Require matching tags and manual Release inputs. Only alpha and beta builds
  skip eSigner in CI. Keep signing credentials out of preview steps.
- For signed builds, sign the app, NSIS uninstaller and installer in electron-builder,
  before blockmaps and update manifests are generated. Do not patch release
  hashes after replacing executables.
- Require SSL.com eSigner credentials, an exact publisher CN and a validated
  tool installation for signed releases. Missing settings or invalid signatures
  stop the build; never silently publish unsigned artifacts.
- Use SHA256 and timestamps. Check the final signed file's trust status,
  exact publisher identity, certificate fingerprint and timestamp before accepting it.
- Prepare dependencies without eSigner credentials. Release and arbitrary-ref
  manual packages require default-branch source. Windows Build Test must
  verify the checked-out SHA and require the exact default branch ref for
  signed builds before dependency installation. Reject other refs without
  falling back to an unsigned build. Keep alpha and beta previews available.
- Check update SHA-512, sizes and blockmaps before uploading any Windows package.
  Require matching signing receipts for signed builds.
  Keep staged app/uninstaller reference checks distinct from installed-file checks.
- Cap each builder process at seven eSigner requests, retain completed receipts
  and avoid automatic retries after a signing failure. Shared credentials also
  share quota with other products.
- Preserve existing valid upstream signatures only for explicitly allowed
  bundled helper paths. For the five OpenClaw security helper paths, require a
  valid timestamped OpenClaw Foundation signature in the hook and recheck
  staged copies after packaging. Never sign over a failed check. Do not treat
  an unrelated publisher on the application or installer as successful signing.
- Do not log credentials, OTP material, signing command lines or raw tool error
  output. Pin and verify the signing tool download.
- Enable updater publisher checks for signed builds. Keep unsigned previews
  on their own channels and out of signed lifecycle acceptance.
- Share implementation between community and enterprise releases, but configure
  credentials independently in their GitHub repositories. Never introduce
  enterprise credentials or private issuer documents into source control.
- Separate offline validation from paid signing and installation acceptance.
  Do not promise that an OV, EV or cloud signature suppresses all SmartScreen
  warnings.
- Keep public PR descriptions, commit messages, comments, specs, test names and
  documentation free of references to unrelated private projects, private
  repositories, internal chats and their workspace paths. Describe ClawX and
  public vendor interfaces directly when adapting an internal reference.
- Run installation acceptance on a disposable Windows runner using one reviewed
  installer. Check its SHA-256 and company signature before execution. Keep
  update testing separate from Windows Build Test. Lifecycle acceptance must
  never build, sign or publish another package.
