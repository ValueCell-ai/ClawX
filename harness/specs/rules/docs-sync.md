---
id: docs-sync
title: Docs Sync
type: ai-coding-rule
appliesTo:
  - gateway-backend-communication
---

For a functional or architecture change, review the affected documentation and
update it in the same PR. In a task spec, `docs.required` records whether the
change needs documentation at any level. It never mandates a README edit.

- Keep the root READMEs focused on product positioning, core capabilities,
  installation, first use and essential precautions. For changes to these
  facts, check the English, Simplified Chinese, Japanese and Russian versions
  and update affected translations. Locale-specific editorial work can stay
  in that locale.
- Document workflows, troubleshooting, upgrade steps and development in the
  relevant `docs/<locale>/` guides. Keep durable runtime details, recovery
  invariants and compatibility evidence in `harness/reference/`. Link to the
  authoritative document instead of copying its contents.
- Keep visual conventions in [DESIGN.md](../../../DESIGN.md), executable
  expectations in the relevant scenarios and rules, and version-specific
  change summaries in release notes.
- Verify the behavior in tests. Avoid coupling tests to README sentences,
  headings, ordering or translated copy.

Describe integrations through ClawX's extension interfaces. Use synthetic
examples and repository-relative paths in public documentation, tests and
review text. Keep private checkout names, version strings and local build
paths out of those examples.
