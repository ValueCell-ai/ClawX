# ACP Chat Architecture And Timeline

Status: current architecture reference, reviewed 2026-09-01.

Related scenario: `acp-chat-experience`

Related rules: `acp-chat-state-and-history`, `attachment-access-safety`, `renderer-main-boundary`

Related tasks: `acp-native-chat`, `acp-media-attachments`, `filter-openclaw-heartbeat-session`, `recover-acp-session-after-gateway-restart`, `show-acp-compaction-lifecycle`, `recover-compaction-tool-pressure`, `embed-subagent-sessions-in-parent-chat`

Known upgrade follow-ups: [tool-card coverage and intermediate assistant text
missing from ACP replay](openclaw-2026-10-5-upgrade.md#chat-compatibility-follow-ups).
The latter is an observed protocol-content discrepancy, distinct from the
structured composer plan projection described below.

## Ownership

Electron Main owns the reusable `openclaw acp` child process, ACP SDK connection, stdio lifecycle, typed host operations, permission responses, and routing envelopes. Renderer owns ACP semantic reduction and presentation. Main must not translate ordinary text, thought, tool, permission, plan, or media updates into a second ClawX Chat protocol.

The normal flow is:

```text
Chat UI -> host-api -> Main ACP service -> openclaw acp
session/update -> Main routing envelope -> Renderer reducer -> timeline -> React
```

Gateway remains responsible for non-Chat capabilities. Renderer Chat does not call ordinary Gateway `chat.history` or `chat.send`, and Main has no Chat-history polling, coalescing, or backpressure specialization. Generic Gateway RPC requests retain Main-owned validation and timeout handling before direct `GatewayManager.rpc` dispatch. Restricted Gateway host-event evidence may supplement asynchronous image-generation completion, but it is not a source for ordinary Chat messages or tool history.

## ACP Semantic Authority

For every Chat semantic and context exposed by ACP, ACP is the preferred authority, not only for `session/load` history. This includes session identity and routing where applicable, workspace and execution `cwd`, prompt and timeline state, and standard resource or attachment semantics. When ACP provides the value or event, Main and Renderer must use it rather than substitute Gateway snapshots, transcript inference, local configuration, or a parallel projection.

An ACP bypass is allowed only when upstream has no equivalent capability. The exception must be narrow, bounded, session- and generation-scoped, and documented with its rationale, source of truth, limits, reconciliation behavior, and removal condition in a Harness reference or rule. It must never become a second semantic authority.

### Subagent Lineage And Titles

ACP `session/list` is the sole lineage membership and title authority for native subagents. Main initializes the existing ACP connection, requires the advertised list capability, and follows opaque cursors without changing the loaded ACP session. It validates every page and stops after at most 128 pages; repeated, blank, malformed, or over-limit cursors return a typed failure instead of a partial family. Duplicate session IDs keep their first listed occurrence.

OpenClaw lineage is read only from `SessionInfo._meta`. A valid `parentSessionId` takes priority, with `spawnedBy` as the fallback when the preferred field is absent or invalid; blank and self-referential candidates are rejected. Only exact `agent:<agentId>:subagent:<childId>` IDs are native children. The result contains the requested current session and its direct children only, with ACP title fallback to the exact session key and deterministic newest-first ordering. Nested descendants belong to their own direct parent and are not flattened into an ancestor's panel.

The family is an in-memory, selected-session-scoped projection. Renderer rejects stale request completion after navigation. A completed structured `sessions_spawn` result whose details report `status: accepted` and non-empty `runId` and `childSessionKey` is only an invalidation signal: Renderer refreshes ACP `session/list`, and never treats tool output as lineage, title, or membership. Historical restoration is bounded by what the current ACP list returns. ClawX has no persistent lineage store and no transcript, announcement, assistant-prose, Gateway-lineage, or UUID fallback for archived, deleted, cleaned, or otherwise unlisted children.

Renderer joins each ACP child to the same exact key in the Gateway session catalog before presenting an action. Latest exact-key Gateway catalog presence gates current child visibility and actionability plus direct-parent return-target availability. Presence does not create lineage membership or titles. Gateway `status` and `hasActiveRun` remain the sole run-state authority through the shared projection, with exact-key `observedBusy` only when that projection is unknown; ACP prompt and local sending state do not drive child status. Drill-down uses normal session selection and ACP loading. A child header returns to the direct parent from ACP rather than browser history, and the action is withheld when that exact catalog target no longer exists.

### Compaction Compatibility

The pinned ACP SDK does not yet accept the draft Session Compaction RFD update. Until it does, patched OpenClaw projects compaction through a standard `session_info_update` with `_meta["openclaw.ai/compaction"]`. The nested payload has `version: 1`, a non-empty occurrence-specific `compactionId`, status `in_progress`, `completed`, `failed`, or `cancelled`, source `threshold`, `overflow`, `preflight`, `manual`, or `transcript`, and optional typed `runId`, `willRetry`, `timestamp`, `reasonCode`, and `reason` fields. Source identifies the trigger and is never overloaded with the failure explanation. Failed terminals may carry a stable reason code and producer-trimmed plain-text reason capped at 500 characters; other states omit those fields. This is a versioned ACP compatibility extension, not a Renderer Gateway path or a second transport.

Live lifecycle evidence comes only from structured OpenClaw events. AgentSession threshold compaction emits its existing agent `stream: "compaction"` start/end events. Explicit context-engine overflow, preflight, and timeout recovery calls emit direct structured start/end events unconditionally around the compaction call, regardless of whether the engine reports `ownsCompaction`; this does not alter the separate in-session AgentSession lifecycle. The actual `/compact` command wraps `compactEmbeddedAgentSession` with the agent lifecycle. A direct `sessions.compact` operation instead emits `session.operation` start/end events for `operation: "compact"`. Gateway unions global operation subscribers with exact-session message subscribers, deduplicates connection IDs and retains scoped broadcast authorization. ACP projects either event shape into the matching pending prompt or the exact loaded session, including passive sessions with no pending prompt. Session operations are buffered during replay; a bounded occurrence/status cache seeded from replay suppresses duplicates and late starts after terminal events. This narrow compaction projection does not enable unrelated parent-run prose in the ambient stream. Every start creates a fresh ID, its terminal event reuses that ID, and a later occurrence gets another ID even within one run. Successful work maps to `completed`, an aborted operation to `cancelled`, and any other incomplete terminal to `failed`; starts omit `willRetry` until a terminal event can provide the boolean outcome. The bridge records emitted updates in its ACP event ledger. No summary is forwarded, and stderr, token-usage changes, and assistant text are not evidence. The 2026.10.5 repair is tracked by [this task](../specs/tasks/fix-openclaw-2026-10-5-acp-compaction.md).

Before provider submission, patched OpenClaw compares measured prompt tokens with the reserve-adjusted budget. When aggregate tool-result text causes the overflow, it converts the token deficit plus the existing truncation buffer into one aggregate character target and carries that target through mid-turn, pre-prompt, no-real-conversation, and post-compaction recovery. The existing truncation planner rewrites older results first while preserving bounded trailing representations and tool-call/result pairing. A compactor response of `no real conversation messages` does not erase measured transcript or rendered-prompt pressure; stale token-state reset remains available only when that pressure is not proven.

This extension has one removal condition: when the pinned ACP SDK accepts the native Session Compaction RFD update and the distributed OpenClaw adapter emits that native update for the same live and replay paths, remove the metadata producer and Renderer version-1 validator and consume the native event instead.

## Conversation model selection

The picker lists concrete configured models and marks the effective current
model when it appears in that list. A session without an explicit choice keeps
using its Agent's configured model internally; the composer exposes no separate
Follow Agent action. Viewing that model does not write a preference. Selecting
a concrete model, including the inherited one, stores an explicit choice for
the destination session. When the current model is unknown, the button uses the
localized model-selection prompt.

Selecting another Agent in the composer starts a new task with the draft's text
and attachments. The model picker, pre-send hooks and prompt use that task's
session and workspace. Existing conversations open from the sidebar. Explicit
retries of previously failed targeted prompts validate their recorded session
and workspace before sending.

Main reads the Gateway's
`sessions.describe` projection and writes `sessions.patch` with
`modelScope: "session"`. The bundled Gateway accepts that scope even when an
administrator has configured Agent-wide or global model switching. An external
Gateway that rejects the field must surface the error. Retrying without the
field could change sibling conversations.

A local draft holds its choice until first send. After ACP session creation,
the host confirms the selection before the first prompt. The Main-owned API
retains its null selection semantics for inheritance, although the picker only
submits concrete models. On a 0.6.1 upgrade the runtime distinguishes old user
overrides from the model a transcript recorded for a previous reply.
Automatic ACP preparation also remains a local draft: an ACP handle alone does
not mean that `sessions.describe` can find a persisted Gateway row. A later
model selection must retain first-send creation permission without granting it
to an existing conversation that was deleted elsewhere.

## Internal transcript visibility

The native ACP transcript projector applies the same structured visibility
policy to full replay, complete-ledger tail import and passive-stream replay
baselines. Records with `display: false` are excluded. User records with
`internal_system` or `inter_session` provenance, in either `provenance` or legacy
`inputProvenance`, are execution/control inputs rather than visible user turns.
This covers compaction/error continuations, asynchronous exec notices, cron
inputs and Gateway recovery without matching English prompt text. Normal user
records quoting those instructions remain visible; subsequent assistant replies,
thoughts, tools and compaction lifecycle updates retain their ordinary projection.
The media supplement follows the same control-user boundary policy so recovered
attachments stay with the preceding visible user turn. General media and
image-generation transcript supplements also exclude hidden assistant and tool
outputs, preventing omitted cards or captions from bypassing native visibility.
The approved internal image-generation completion user record may still provide
task metadata without displaying its control prompt. Main's duration extraction
uses the same canonical/legacy control-user policy and does not extend visible
turn duration with hidden assistant or tool outputs.

Missing or incomplete ACP ledgers reconstruct their visible history from native
transcripts without persisting that fallback. Existing complete ledger events
remain authoritative; this repair does not guess which unattributed historical
ACP user chunks to delete. The report export lacks the customer's ACP ledger and
per-update trace, so its actual first-entry path is not proven. See
[internal control replay evidence](acp-internal-control-replay.md).

## Multi-stage terminal replies

The Gateway may stream separate assistant messages before and after a tool, then
send `chat.state=final` with their whole-run aggregate joined by blank lines.
Comparing that aggregate only with the last message repeats earlier replies in
both live Chat and the recorded ACP ledger. The normal-provider Playwright
comparison reproduced this on both the internal-visibility repair and the
`origin/main` runtime at `d608f8af`; native transcript text itself was not repeated.

### Protocol types and message identity

The layers expose different operations; Gateway protocol v4 does not imply ACP
protocol v2. The pinned OpenClaw adapter and ClawX currently negotiate ACP v1.

| Layer | Available identifiers and operations | Boundary relevant to this repair |
| --- | --- | --- |
| OpenClaw Gateway | `state: delta/final`, `deltaText`, `replace`, `runId`, `seq` | The captured final aggregate did not identify its constituent messages. Run identity and frame order do not identify which earlier messages a snapshot should replace. |
| ACP v1 ordinary assistant output | Append-only `agent_message_chunk`; optional `messageId` | One captured reproduction emitted 63 assistant chunks without a `messageId`. The adapter emits no ordinary full-message replacement for them. |
| ACP v2 draft | Required message IDs; `agent_message_chunk` appends and `agent_message` replaces content under the same ID | These operations describe a possible replacement model, not the protocol currently negotiated by this bridge. |

The [ACP v1 prompt-turn specification](https://agentclientprotocol.com/protocol/v1/prompt-turn)
documents optional message IDs. The [v2 migration guide](https://agentclientprotocol.com/protocol/v2/migration#whole-message-upserts)
defines ID-addressed whole-message updates and labels v2 as draft, requiring
explicit version negotiation and a gated rollout. These sources were checked on
November 13, 2026. SDK types or Renderer support for a replacement-shaped update
alone do not establish peer support or permit silently sending v2 updates on v1.

### Current compatibility behavior

The patched pending-prompt projector retains at most 2 Mi characters of actually
emitted text for the current run, including native preambles. Tool starts and
explicit v4 empty replacements close the current text segment. The latter also
resets the per-message snapshot comparison, preserving identical independent
messages. Gateway callbacks can overlap while delivery is pending, so text is
tracked synchronously after ACP queues each update, before awaiting delivery. A
failed delivery invalidates that prefix; a late failure from a predecessor cannot
invalidate its successor. Only at terminal projection or missed-terminal recovery
does the adapter compare the final aggregate against those ordered segments. A
matching prefix emits only its unseen suffix; a mismatch or exceeded bound
retains the existing snapshot behavior. Trusted successor adoption clears this
state.

The adapter already uses `state: final` to distinguish terminal events. The
`startsWith` check does not discover that event type: it checks the overlap
between a reconstructed run prefix and the terminal aggregate. Both paths still
produce append-only ACP chunks; neither can retract previously displayed text.

### Reliability preconditions and limitations

Let `P` be the ordered content already queued for this run, represented in the
final producer's scope and normalization, and `F` its authoritative final text.
Appending `F.slice(P.length)` is correct when
`F = P + suffix`. The compatibility check is conditional on that relationship;
the prefix operation itself does not prove that the reconstructed `P` represents
the same logical messages or that every source chunk reached it.

The reconstruction closes segments on tool and empty-replacement boundaries,
trims their edges and joins them with blank lines. Those boundaries, scope and
normalization must match the producer's aggregation. A terminal that describes
one message instead of the whole run cannot be safely aligned by textual
similarity alone. Even when the model never rewrites a sentence, incomplete or
misordered delivery can break the prefix relationship. For example:

```text
Source chunks:      A -> B -> C
Delivered content:  A -> C
Final text:         ABC
```

This illustrates a limitation, not a transport-loss incident reproduced in the
investigation. `AC` is not a prefix of `ABC`, even though finalization did not
rewrite the generated content. On a failed match, invalidated state or exceeded
bound, the existing snapshot fallback may append the aggregate and repeat text.
It does not recover arbitrary interior gaps or overwrite an earlier sentence
corrected by the final snapshot. Exact prefix matching is therefore not a
general message deduplication or authoritative correction protocol. Existing
persisted ledger entries remain unchanged.

### Validation and upgrade provenance

Installed ACP regressions cover v4 append operations and resets, legacy and
cumulative snapshots, native preambles, legitimate repeats, unseen final tails,
missed terminals and overlapping or failed deliveries. Electron coverage uses
updates and replay collected from that subprocess. A real-provider Playwright
run also verified the reported prompt through settlement, session switching and
a fresh load after window reload. These checks establish the enumerated cases,
not correctness for every possible combination of snapshots and chunks.

The older text-delta workaround began with `e04ab51c` on OpenClaw 2026.7.1-2.
The workaround and its later snapshot helper were ported in the 2026.10.5
upgrade `44a43113` and retained by the 2026.10.10 upgrade `31b5ebe3`.
Reconstructing those historical adapters from the original packages and their
Git patches found byte-identical
`resolveAcpTextDelta` and `resolveAcpEventTextSnapshot` helpers. Replaying the
normalized sequence `A -> B -> final(A+B)` through all three historical handlers
repeated both parts. This is a previously uncovered combination, not evidence of
a dropped copy of that patch. No real-provider 7.x Gateway comparison was run,
so this audit does not establish when the producer first emitted that sequence.

### Replacement model and removal condition

A durable correction path needs producer-owned message identities shared by
chunks and their authoritative snapshots, explicit append/replacement operations,
and preserved message boundaries around tools and preambles. A whole-run final
must retain its constituent messages and their IDs; adding a terminal kind to a
single joined string does not identify replacement targets. The bridge and
Renderer can then replace content under the matching IDs while keeping timeline
placement, session/run scope and replay-generation isolation.

That path requires an explicitly negotiated protocol or compatibility extension;
upgrading an SDK or accepting extra fields in a reducer is insufficient. ACP v2
draft provides relevant primitives but is not enabled by this repair. Remove the
terminal prefix workaround only after the producer, adapter and client support
the replacement contract and tests cover interior corrections, missing chunks,
normal repeats and reconnect/replay behavior. Until then this repair remains a
bounded compatibility fix for the verified producer sequences.

## Identity And Race Protection

Renderer-visible session identity is the OpenClaw Gateway session key. Main may hold a different ACP session id returned by `newSession`; it rewrites downstream routing to the matching Gateway session key. Loads on the shared ACP connection are serialized. A routing envelope carries the session key and the Main-owned generation token for the matching load or live prompt. Renderer uses a separate local request sequence to reject stale load completions; preparing a local-only session must not advance the ACP generation. Renderer ignores updates, permission requests, and asynchronous hydration results whose session or generation matches neither the selected session nor a retained live prompt. Generation is an in-memory race token rather than a durable sequence; Main may restore the previous value when a load fails, so code must compare it together with session and current-operation state rather than assume global monotonicity.

While `session/prompt` is pending, Main retains a bounded session-id routing context and Renderer retains that prompt's reduced timeline and original client-observed turn start in memory. This lets another page or conversation be viewed without dropping the original stream or resetting elapsed time. Returning to the live conversation reactivates its existing ACP context and restores the memory snapshot without invoking the underlying ACP `session/load`; updates received during the handoff are still generation-filtered. Because the transcript for that turn is necessarily partial, reactivation must not start historical timing supplementation or replace the restored running timer with a completed duration. Prompt settlement releases both live contexts, after which returning uses ordinary ACP replay plus bounded timing metadata. This is live operation state, not a second history ledger, and it is never persisted.

OpenClaw 2026.10.5 already owns recovery scheduling and admission. After its native reservation and session fence admit a distinct recovery run, the ClawX patch copies the validated direct predecessor into run routing as `resumedFromRunId`. Chat, agent, exact-session tool events and approval requests carry that producer-owned lineage. ACP adopts only a matching predecessor and exact session, resets per-run text and tool state, and rebinds cancellation to the new run. Interrupted tools receive a failed checkpoint instead of remaining in progress.

Main passes an eight-minute (`480000 ms`) accepted-prompt budget derived from liveness detection, bounded bootstrap, control probes and the complete readiness-probe schedule. Unacknowledged sends retain a five-second deadline. Failed reconnect handshakes share the original outage deadline; they cannot restart that clock. A one-second reconciliation loop continues across transient lookup failures, and all awaited results check their observed run and disconnect context before settlement. A missing reconnect catalog row cannot switch away from a live ACP conversation; explicit deletion still removes it.

A new ACP session can precede native session materialization. Prompt subscription interest must survive an initial `sessions.messages.subscribe` failure, retry after send acceptance, and remain registered for reconnect recovery. During a recovery outage, failed subscription acquisition is retried alongside reconciliation. Releasing or replacing a prompt still releases exactly its own interest. Without this, ordinary tools reach the original `chat.send` connection but recovered tools have no eligible subscriber.

### Gateway reconnect admission and errors

Main and ACP own independent Gateway WebSockets. After a completed turn and
Gateway restart, new session/new, session/load, session/resume, session/list and
session/prompt operations wait for ACP's authenticated connection and reconnect
subscription recovery. The default wait is bounded at 60 seconds; prompt
admission shares its original deadline across the readiness check before
subscription acquisition and the recheck immediately before native run creation.
This queue is separate from the existing accepted/unacknowledged run recovery
budget. Cancellation or supersession settles the queued prompt and aborts its
readiness waiter so it cannot send later. Recovery completion is scoped to its
connection generation, and shutdown rejects all remaining waiters. No previously
sent chat.send is retried by this gate.

ACP SDK internal errors can retain the original cause in data.details. Main
extracts only bounded message/details/error/cause fields and safe protocol codes,
redacts credentials, and uses the resulting description consistently in the
operation response, log and ACP trace. Arbitrary request/config/headers fields
are not forwarded. A known reconnect timeout also carries a typed code for the
Renderer's four-locale explanation while retaining the concrete diagnostic
reason. Live evidence and validation are tracked in
[the existing restart task](../specs/tasks/fix-openclaw-2026-10-5-acp-restart.md) and
[the live verification report](openclaw-patch-live-verification.md#gateway-重启后新一轮消息的入场与错误透出2026-10-30).

### Run-scoped terminal reconciliation

`agent.wait` takes the current run and session key. Native-admitted successor routing is retained in the existing bounded job cache, allowing ACP to discover a run whose live events were missed, including a completed successor. After a further process restart, durable terminal fallback requires an exact `lastRunId`, no active lifecycle owner, a terminal status and a finite end timestamp. The existing sharing authorization runs before and after the wait, and terminal text recovery independently matches transcript run/session receipts. Session-wide status or a later run cannot settle an older prompt. Renderer continues to use ACP notifications and prompt completion, with normal generation, session and workspace guards.

A Gateway lifecycle error is provisional while its retry-grace timer is active. Gateway retains the live assistant buffer during that grace and terminal Chat projection flushes it before clearing run state. If the same run emits a subsequent lifecycle start first, Gateway clears the prior attempt at that retry boundary so old and new attempt text cannot merge. An aborted terminal also includes the buffered assistant snapshot, and the ACP bridge records any unseen suffix before settling the prompt as cancelled. A true error terminal may flush real buffered assistant text as an ordinary delta, but its synthetic error message remains error state rather than assistant prose. The pinned ACP bridge rejects the pending prompt with the Gateway-provided error message rather than converting the error to a successful stop reason. Renderer retains any assistant deltas delivered before that rejection and renders the prompt failure after a non-empty timeline, adjacent to the interrupted output.

`messageId` and `toolCallId` are opaque identities within one loaded timeline. They are not durable UI identities across loads. Timeline sequence values and DOM anchors are also local to the active snapshot.

## History Authority

ACP `session/load` replay is the primary source of Chat history. ClawX does not persist a parallel ledger or reconstructed history. OpenClaw replays complete ledger entries unchanged and in order, and reconciles their tail with its existing bounded `sessions.get` response (up to 1,000,000 records). Native commit time (`__openclaw.recordTimestampMs`, with a finite message timestamp fallback) must be strictly newer than the greatest ledger event time; a durable record ID or transcript source/position is also required. Control-user messages and invalid or duplicate records are excluded. The adapter atomically imports eligible text, thoughts and tool boundaries into its existing SQLite ACP ledger, with record identities under `openclaw.ai/transcript-replay` in `_meta`. Source event time is retained for coverage while session update time remains the real operation time. Concurrent readers reread the latest ledger inside the transaction. An import is all-or-nothing; failed reads preserve existing replay, and existing ledger retention rules still apply.

A known run's already delivered text can be a prefix of a later durable record. The adapter uses the bounded native aggregate and per-record offsets to append only that run's unseen suffix; a mismatch or a truncated aggregate leaves existing content untouched. This is a guarded legacy heuristic, not a general protocol guarantee or a repair for missing content inside an already-covered interval. New assistant records use paragraph separation without changing prior ledger text. Run-scoped baselines remember replayed text, thought, tool and terminal state before buffered events drain, so overlapping live delivery cannot duplicate a restored completion. The same baseline protection applies to incomplete-ledger fallback. When the ledger is incomplete or unavailable, native transcript fallback continues to restore included tool records and completed compaction metadata without loading or implying unbounded history.

OpenClaw emits replay through ordinary `session/update` notifications and completes the replay before `session/load` returns. The patched adapter establishes its passive exact-session subscription first, buffers matching Gateway Chat and Agent events while transcript replay is being fetched and emitted, computes the replay text/thought baseline, and then drains those events in arrival order. It retains the previous ambient owner and subscription until replay, snapshot, and command emission all succeed; a failure restores that owner and releases the failed replacement so Main and the adapter roll back together. Main collects the replay notifications and drained updates for the active load generation and returns them with the load result instead of forwarding them incrementally. Renderer temporarily groups generation-matching host events that arrive during the IPC result handoff, then runs the normal reducer over the combined batch and publishes the resulting timeline in one state update. These are in-flight transaction buffers only, not history caches; after load, each live update continues through the normal host-event route and is applied immediately without a Renderer batching timer. Permission requests are accepted only after the current loaded session starts a prompt, preventing load-time or handoff requests from creating invisible waiters.

After a live prompt settles successfully, Renderer performs one hidden `session/load` for the same session and reduces its replay batch into a fresh timeline. The live timeline remains visible during this hydration and is replaced atomically only when replay is non-empty and the session, generation, load request, and connection identity are still current. Failed, empty, resumed-active-prompt, and stale replays leave the settled live content unchanged. A successful empty or resumed load still advances the Renderer routing generation to the generation already committed by Main, without replacing visible timeline items.

The pinned adapter retains one passive Main-owned `sessions.messages` subscription for the currently loaded session, separate from prompt-lifetime subscription references. A later no-pending `announce:v1` run for precisely that session is projected as ordinary recorded ACP thought or assistant deltas. The same path accepts an ordinary no-pending run only for an exact loaded canonical `agent:<agentId>:subagent:<childId>` session, because a native child started by `sessions_spawn` has no pending prompt on this ACP connection. That child also receives commentary Agent events as recorded thought chunks plus recorded tool start, update, and result events through the same run-scoped route. Session replay seeds the run's cumulative assistant and thought baselines; tool boundaries preserve those baselines because the next Gateway message remains a whole-turn cumulative snapshot, while a real user message starts a new baseline. Its terminal records a session snapshot checkpoint, allowing later ledger/tail replay to reconcile without duplicate live output. Ordinary parent runs, malformed child keys, blank run IDs, and all mismatched sessions remain ignored. This is an OpenClaw ACP adapter bridge feature, not a Renderer Gateway or transcript-history bypass.

There are exactly two approved transcript-derived content supplements. ClawX may recover asynchronous image-generation completions with proven `image_generate` context, and it may recover explicit line-leading assistant `MEDIA:` attachment directives omitted by OpenClaw ACP. Both are bounded, marked, memory-only projections. Separately, Main may extract metadata-only whole-turn timing because ACP replay omits original timestamps. Renderer can attach that timing only to an unambiguously matched ACP turn; it cannot reconstruct ordinary assistant text, thoughts, tool cards, plans, permissions, file activity, or missing turns. See `harness/reference/acp-generated-media-and-diagnostics.md#bounded-transcript-exceptions` for the content compatibility grammar and timing boundary.

### Composer Plan Projection

The composer plan indicator is a read-only Renderer projection of the active ACP timeline. It considers only non-failed `update_plan` tool calls and validates their structured `ToolCallItem.input.plan` as a non-empty ordered list of non-empty steps with `pending`, `in_progress`, or `completed` status and at most one in-progress entry. It selects the newest valid candidate, falling back to an earlier valid one if a newer call fails or is malformed. Tool output, assistant prose, and an unstructured tool title never reconstruct plan entries.

The plan recomputes whenever the active visible timeline changes and has no persistence, global cache, transport, Main API, or mutation control. Switching sessions, reloading, and restarting restore it only when ACP replay supplies the validated structured input; otherwise it is hidden. The composer renders the projection above its normal controls as a keyboard-accessible, initially collapsed status pill with completed and total counts. Expanding reveals source-order task detail in a bounded in-flow panel; expansion is transient component state and resets when the component mounts for another session.

## Timeline Model

The Renderer keeps an in-memory `AcpTimelineSnapshot` with ordered item ids, item records, open message segments, tool and permission state, and ACP metadata. The exact TypeScript types in `src/lib/acp/` are authoritative; the stable conceptual item kinds are:

```ts
type TimelineItem =
  | MessageSegmentItem
  | ThoughtItem
  | ToolCallItem
  | PermissionItem
  | PlanItem
  | CompactionItem;

type MessageSegmentItem = {
  kind: 'message-segment';
  id: string;
  role: 'user' | 'assistant';
  messageId: string;
  segmentIndex: number;
  parts: RenderPart[];
};

type CompactionItem = {
  kind: 'compaction';
  id: string;
  compactionId: string;
  status: 'in_progress' | 'completed' | 'failed' | 'cancelled';
  source: 'threshold' | 'overflow' | 'preflight' | 'manual' | 'transcript';
  runId?: string;
  willRetry?: boolean;
  timestamp?: string;
  reasonCode?: string;
  reason?: string;
  historical?: boolean;
};
```

The reducer preserves first-seen ACP order and patches existing items in place. It validates compaction metadata version, ID, status, source, and optional field types before creating `compaction:<compactionId>`. A first-seen occurrence closes open message segments and enters the flat timeline; later metadata with the same ID updates that exact item without moving it, including terminal failure details, while another ID remains a separate ordered marker. Replay marks the item historical, and first-seen optional metadata and historical provenance survive later updates. Interleaving any other process block with assistant text also closes the current segment; later text for that message creates another segment. Gateway assistant updates may be complete snapshots or non-prefix chunks. The embedded stream subscriber tracks parser-observed and successfully emitted assistant text separately and reconciles message-end snapshots against emitted state before lifecycle terminal delivery. The OpenClaw ACP bridge emits only the unseen suffix of a strict extension, ignores an identical or stale prefix, and emits a non-prefix update in full so a shorter trailing fragment is not dropped and a new segment is not sliced by stale character count. Replay and live updates use the same reducer path. Optimistic user segments are allowed and are coalesced with the ACP user echo.

The remaining prefix comparison is a bounded legacy compatibility heuristic, not a general stream algorithm. The pinned `openclaw@2026.10.10` pending-prompt adapter consumes Gateway v4 `message`, `deltaText` and `replace` through the native stream-message merger. Empty replacements establish a fresh message comparison, and terminal whole-run aggregates use the separate reconciliation described above. ACP chunks remain append-only: this does not provide in-place replacement of previously displayed text. Without explicit producer boundaries or stable message identity, text alone cannot classify a repeated or rewritten snapshot correctly in every case; do not extend this heuristic into a Renderer text filter.

UI-only state such as card expansion, scroll position, selected artifact, composer draft, copy feedback, and lightbox state stays outside the reducer.

## Display Grouping

The protocol timeline remains flat. `src/lib/acp/timeline-groups.ts` derives display groups at render time:

- A user item starts or extends a user group.
- All non-user items between user boundaries form one assistant turn.
- Assistant-side items before the first user item still form a visible assistant turn.
- Grouping never infers ownership from `messageId`, `toolCallId`, `_meta`, or synthetic persisted turn ids.

An assistant turn has one identity column and one copy action. Copy includes textual assistant segments and excludes tool output. The header shows elapsed time. Hovering over a completed turn or focusing a control inside it reveals the local completion date and time beside the copy action. Live timing runs from optimistic send until prompt settlement. Historical timing runs from the matched transcript user record to the latest assistant or tool-result record before the next real user. The footer uses the same end timestamp and omits it when unavailable. Transcript users with trusted `inter_session` or `internal_system` provenance are internal control records rather than real-user boundaries; this keeps a recovered response attached to the original turn across a Gateway restart. Missing or ambiguous timing stays hidden. Tool cards render inline in original order, preserve preformatted whitespace, auto-collapse one second after live completion, respect manual override, and start collapsed when historical and completed.

## Attachments

Standard ACP `resource_link` and URI-backed `resource` content is the preferred attachment path. OpenClaw ACP currently projects assistant text and thought content but can omit assistant media while removing `MEDIA:` directives from the visible live reply. Until upstream emits standard resource content, the bounded explicit-`MEDIA:` supplement may add a marked compatibility attachment to the matching turn without manufacturing an ACP event.

Standard `resource_link` mapping preserves its URI, name, title fallback, MIME type, and size when supplied. A URI-backed embedded `resource` uses the same model and metadata precedence; embedded content without a usable URI becomes unavailable rather than entering an unrelated unsupported-content path. Exact TypeScript models remain authoritative.

Renderer keeps attachment references and compatibility projections in the active in-memory timeline. Main owns ACP session and relative-path context and resolves, reads, and opens every attachment against the exact session and generation. Existing regular files may resolve outside the active workspace, but a prior resolution is not reusable authorization and Renderer cannot supply a replacement execution cwd. Native ACP evidence wins when it resolves to the same identity as compatibility evidence. The complete authorization and URI boundary is documented in `harness/reference/acp-attachment-access-control.md`.

Assistant grouping lifts attachments from message, thought, and tool-output segments into one ordered turn list after all prose and process items and before file activity. This prevents an early resource block from appearing above later assistant prose. User grouping similarly renders all prose before ordered attachments. User-selected images render as Main-generated thumbnails whose hover overlay identifies the file. Other available attachment cards show the filename followed by the muted, truncating path represented by their explicit source reference; unavailable attachments remain basename-only.

Available attachment cards contain a primary semantic action with keyboard activation, an accessible action and safe filename, standard focus visibility, and the established hover state. Eligible local assistant Preview cards may also contain a compact secondary Open With sibling button; controls are never nested and secondary interaction cannot activate Preview. Pending and unavailable rows remain announced but disabled. Supported session-valid local files use the Preview panel, other local files use the system application only after a click, and HTTP or HTTPS attachments open externally only after a click. One malformed or unavailable attachment cannot suppress prose or sibling attachments. Image-generation completion remains an inline-image experience. It shares transcript coordination and opaque resolved identities with attachment recovery but is not converted into an attachment card.

## Chat Behaviors

- The primary Chat view renders process activity directly in the ordered ACP timeline.
- Live compaction renders as a localized status row that updates in place from compacting to completed, continuing, failed, or cancelled. A failed row displays its localized bounded reason when provided; other states hide it. Historical replay renders each included completed occurrence separately in response order and remains non-announcing. The row never displays the compaction summary.
- A recoverable initial `reply was never sent` load failure may leave an empty new-chat page usable; prompt failures remain visible.
- The working indicator follows the same sending state as the Stop action and supports reduced motion.
- The question directory is derived only from active user message segments. Duplicate text remains separate, titles use the first non-empty Markdown part, and textless entries use a localized fallback. Fewer than two questions disables navigation. When open, the directory floats above the conversation without changing the chat column width. Selection scrolls smoothly to the current-snapshot anchor; a missing anchor is a safe no-op. The UI caps the directory at 300 recent entries and reports the hidden count when older entries are omitted.
- Heartbeat-only desktop sessions are hidden only when the exact OpenClaw heartbeat sentinel is present and there is no real user content. A title such as `ClawX` or `main` is never sufficient. The guard applies to list, startup selection, refresh, and cached summary hydration without deleting OpenClaw history.

## Validation Anchors

Key tests live in `tests/unit/acp-*.test.*`, `tests/unit/openclaw-acp-compaction-patch.test.ts`, `tests/unit/openclaw-restart-recovery-patch.test.ts`, `tests/unit/acp-timeline-groups.test.ts`, `tests/unit/attachment-access.test.ts`, `tests/unit/chat-question-directory.test.tsx`, `tests/e2e/chat-acp-inline-timeline.spec.ts`, `tests/e2e/chat-acp-process-timeline.spec.ts`, and `tests/e2e/chat-acp-attachments.spec.ts`.

This reference consolidates the former ACP native Chat, Chat polish, turn grouping, and question-directory design documents. Later implementation decisions supersede the original no-optimistic-message rule, the assumption that ACP id always equals Gateway session key, and segment-level assistant copy controls.
