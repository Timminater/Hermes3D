# Native Hermes reply and subagent activity

Open a local agent's chat in the office. Its header and the expanded chat roster show active child subagents while Hermes reports them for that conversation. A child already observed can remain visible after a successful parent reply until its own completion. A failed or interrupted turn clears the children attributed to that turn. Live counts reset on disconnect or an event gap.

When Hermes reports attributable usage, the assistant message shows its output tokens. The figure counts the output that Hermes attributed to the parent turn across its model calls. The provider may include output used for reasoning and tools. Earlier replies, failed or interrupted turns, and gateways without the matching usage frames have no token badge.

## Native contract

Verified against Hermes Agent `9c2fd4d5c0dd36e9c31ede2bb1bae7f05b1bb132`.

- `gateway/local_viewer_events.py` and `tui_gateway/tool_progress.py` forward `subagent.start` and `subagent.complete` with `subagent_id`. Hermes3D deduplicates by child ID within the session and fences events with native admission, generation, replay epoch and sequence where available. Tool invocations can dispatch several children. The session usage field `active_subagents` reports process-wide async delegation units, which lack conversation ownership.
- `gateway/session_usage.py` exposes `session.usage.last_turn_tokens`, computed from the turn's starting output counter in `gateway/run_turn_runner.py`. Hermes3D uses a positive count from the admitted turn when its accompanying cumulative output, total and call counters agree with `message.complete.usage`. The label describes output tokens. Legacy gateways that only provide cumulative usage, receipt-only completions and historical messages lack this per-turn measurement.
- Live counts represent identified children observed on the current event stream. A reconnect or gap without the originating events can leave children uncounted. An unscoped completion can remove a known detached child. Hermes3D does not persist live counts or infer them from transcript contents. Output tokens remain attached to the live transcript entry while that entry is available. A fresh history load may have only the provider's text and timestamp.
