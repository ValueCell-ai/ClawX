---
id: models-configuration-experience
title: Model management presents saved configuration and preserves browsing intent
type: ai-coding-rule
appliesTo:
  - chat-workspace-and-navigation
  - gateway-backend-communication
---

Keep model services and their configured models in AI Models; choose models in
Assistants and individual tasks. Do not show a global-default summary or default
service badges. Do not automatically set a global default when adding a service.
Keep the standard page heading and icon tabs. Tab panels retain a short explanatory
subtitle, without repeating the tab title or icon as a second heading. Voice/image
edit actions use a primary Edit button at the right of their description toolbar,
matching provider creation's toolbar position. Preserve these subtitles in empty
and configured states; do not duplicate edit controls inside the summary.
Provider rows show the saved service name and neutral model chips with shared
ModelIcon assets. Show two chips and an overflow count with the remaining IDs
available in a tooltip. Keep endpoint URLs in the configuration form rather than
repeating them under every service. Custom services use the shared server icon;
retain credential problems as explicit status labels. The read-only model list
in the editor reuses the same ModelChip treatment and preserves every model ID.
Voice and image summaries keep the service name and service icon as their primary
identity, followed by a ModelChip, without repeating the endpoint hostname.
Provider rows expose edit and delete directly as compact named icon buttons with
localized tooltips. Do not hide these two actions in an overflow menu. Editing
returns focus to its actual opener when the configuration dialog closes.
Assistant and task model controls must reuse `src/components/common/ModelPicker.tsx`.
Keep provider grouping, ModelIcon, compact option spacing, selection dots and
Radix dismissal/motion in that shared component; consumers own persistence only.
Set listbox option roles and tab stops only in the interactive panel variant;
menu options rendered with asChild retain Radix's radio roles and focus attributes.
Preserve Radix-generated trigger IDs and link external labels with aria-labelledby;
overwriting the trigger ID breaks dismissal ownership during rapid reopening.
Do not infer a global default solely from a credential account or imply every assistant
and existing conversation will change. Keep missing metadata explicit.
Display registered models as individual read-only list items, never comma-join them
inside a single-model input. Creation accepts one model ID and explains that
comma-separated input is unsupported. Existing native defaults remain compatible
and are never migrated as part of this presentation change.

Manage fallback settings in the service's advanced configuration, using the
existing same-provider model IDs and cross-provider account choices. Assistants
expose their default model without global or per-assistant fallback editors.
Preserve existing provider settings and native global/assistant chains, including
unknown references and explicitly empty chains. Update the default service's
native fallback chain only when its fallback settings are explicitly edited.
Resolve the fallback owner from the explicit OpenClaw default chat model.
If no service owns that default, explain the limitation instead of displaying
editable fallback controls. Recheck ownership during the native write and retain
references outside the account's settings. Unrelated service edits and OAuth
setup preserve both the native primary and the fallback chain. Register OAuth
models and their authentication protocol without selecting the account.

For MiniMax, prefer the actual credential type over a cached vendor default.
Keep device OAuth credentials intact when migrating API key accounts. Check
fallback ownership before persisting an edit. A rejected edit must leave cached
settings and secrets intact. Persist the account and credential before publishing
a new endpoint and fallback chain together. Recheck the owner at publication.
On failure restore only this edit's changes and allow retrying the same values.
After acceptance, sync agent model files using the
saved key and endpoint, even when the same edit also changed fallbacks.
Keep the bundled OpenClaw implicit chat resolver from selecting the ClawX
image-only relay, including when that relay was registered before chat services.
Explicit task model selection retains OpenClaw's strict selection policy.

Add and edit forms share dialog and connection-field patterns. Retain existing validation,
OAuth, local-provider defaults and immutable model-ID behavior. Keep diagnostics behind
advanced disclosure and preserve native Host API authority and secret handling.
In Add service, scope credentials and form drafts to the chosen service. Preserve input
when switching authentication for that service. Validate required fields inline before
contacting the provider. Keep connection presets above the fields they populate, with
separate URL and model drafts. During OAuth, use the shared footer for the next action
and cancellation. Pass the chosen model ID through the native OAuth request.
Show each regional service as its own adjacent option in the left list. Let the service
list and form scroll independently and keep the two footer buttons anchored as the
service, authentication method and form height change.
Reuse the split layout for voice and image settings. Voice shows the supported
presets in the left list. Image shows its single compatible endpoint and the
advanced controls, without presenting extra providers. Built-in voice presets
determine their API type and display it in the configuration form. Custom
endpoints use the OpenAI Audio Transcriptions API. Reuse a saved voice key only for the preset it
was configured for.

The range at the top of Usage scopes the summary, chart and details. Keep service
names in charts, detail sources and filter groups consistent: resolve recorded provider
IDs through saved account/runtime identities and the provider catalog. Display an
assistant's name in a neutral icon badge, separately from its provider. Unknown
or deleted identities keep their recorded IDs; an ambiguous runtime key must not
be attributed to an arbitrary account. Name resolution is presentation only:
grouping, filtering and totals continue to use the original model/provider keys.
Keep chart grouping independent from the detail filter, which identifies a model/provider pair.
Only a range or detail filter change resets pagination. Chart grouping and background
refresh preserve valid page selection, and invalid pages are clamped when records shrink.
Usage opens in the time view. Model bars reflect relative totals and show the
highest-usage entries. Reuse ModelIcon in model bars and detail rows. The detail
filter uses ModelPicker, grouping historical models by provider and offering an
All models option. The 7-day and 30-day ranges are rolling windows. Include every
overlapping local date, even when
its usage is zero. For all-time charts, use weeks or months as the history grows and
keep empty periods. Center each date tick under its bar. Time bars share one Tab
stop, and arrow keys move between periods. Hover and focus expose exact totals and
breakdowns through the shared tooltip. Keep output, totals and cost in view at
narrow widths, with token breakdowns available through shared popovers. In
developer mode, underline output values that can open recorded content. Use the
shared Dialog and return focus to the output value on close.
