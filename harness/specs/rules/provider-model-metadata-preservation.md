---
id: provider-model-metadata-preservation
title: Provider Model Metadata Preservation
type: ai-coding-rule
appliesTo:
  - gateway-backend-communication
---

When ClawX rewrites an explicit `models.providers.*` entry, existing model rows
must be merged by exact model ID instead of reconstructed from only `id` and
`name`.

All fields on an existing matching row are user/runtime-owned metadata and must
survive provider save, update, default-switch, and reload flows unless a task
explicitly owns that field.

New model IDs may receive deterministic capability defaults, but metadata from a
different model ID must never be copied onto them.

Provider synchronization fills missing `input` modalities on custom-provider
and agent `models.json` rows using the shared conservative inference. Explicit
input declarations, especially text-only deployments of otherwise visual model
families, remain authoritative. Do not infer context limits as a side effect.

Custom-provider model rows (`models.providers.custom-*`) must not receive an
inferred `contextWindow` or `contextTokens` from their model names. Existing
rows missing both fields remain unset. Rows that already declare either field
are user-owned and must never be modified. Compaction applies transport ceilings
to explicit values and otherwise uses the 50000-token reserve fallback.

Provider-level request settings are also preserved on rewrite. ClawX must not
inject a default `timeoutSeconds` into provider entries; absent values remain
absent and explicit values remain user-owned.

When the effective chat API is `openai-completions`, set the model's `api` to `openai-responses` if its trimmed ID starts with `gpt` (case-insensitive). Keep provider defaults, subscription transports, other protocols and the dedicated image relay intact. Routing applies even when reasoning is disabled. The GPT prefix alone implies no reasoning capabilities.

For the exact IDs `gpt-6.2-astra` and `gpt-6.3-astra` on OpenAI-compatible routes, ClawX supplies Responses reasoning metadata during provider delivery and startup repair. Preserve explicit effort lists and deployment limits. Skip the legacy Completions default for all GPT models and clear previously generated `none` or `low` body efforts for migrated GPT Astra aliases. Preserve unrelated parameters.

For `qwen4-max` on supported custom routes on Chat Completions and Responses, replace the legacy non-reasoning fallback with the model's [native effort levels](https://help.aliyun.com/zh/model-studio/qwen4-max). Respect explicit compatibility settings, effort lists and other providers. Map off to `none` and let the Gateway resolve Ultra to `xhigh`.

Supported deployments of DeepSeek V4.1 Flash and its 1017 alias use the native DeepSeek Chat Completions toggle. Project capabilities onto existing model rows during delivery and repair. Other custom routes can declare the DeepSeek wire format explicitly. Preserve alternate protocols and explicit compatibility settings. Keep per-turn thinking choices out of provider defaults and per-account storage.

ClawX supplies a compatibility default for non-GPT Astra models. Each such model under a
`custom-*` provider using `openai-completions` receives
`agents.defaults.models["provider/model"].params.extra_body.reasoning_effort =
"low"` when no reasoning effort is already configured. OpenClaw reads request
parameters from this per-model runtime map, not provider-catalog rows in
`models.providers.*.models` or per-Agent `models.json`. The exact legacy
ClawX-generated value at that path, `"none"`, must migrate to `"low"` because
Astra upstream no longer accepts it. Never overwrite any other explicit
reasoning-effort value, and do not apply the default or migration to other
models, protocols, or providers. Provider deletion must remove matching entries
from both default and per-Agent model catalogs so generated runtime parameters
do not leave stale models behind. When deletion empties an `agents.*.models`
map, keep an explicit empty object in the `config.set` payload: OpenClaw treats
this as a protected map and preserves its old entries when the field is omitted.

The built-in `minimax-portal` and `minimax-portal-cn` catalogs declare the same
`MiniMax-M4` capabilities: reasoning, text and image input, a 1,000,000-token
context window and a 262,144-token maximum output. Keep these defaults scoped
to the exact model ID in each catalog.
