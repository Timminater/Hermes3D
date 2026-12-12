# Standalone team runs (R33)

Enable team runs on the standalone gateway adapter with `HERMES_ADAPTER_TEAM_RUNS=1` and a configured `HERMES_ADAPTER_TOKEN`. Restart the adapter, then connect Studio with the same gateway token. The gateway advertises team operations only when both settings are active.

In **HQ → Team runs**, enter a shared goal and separate instructions for two to six specialists. Starting the run reserves the specialists together and sends each assignment through its existing Hermes chat session. The run lists the outcome and response for each member. Cancel a running team from the same panel. Recent runs are available after reconnecting.

The primary standalone agent can also use `list_team` and `delegate_team` in its normal chat loop. Give the primary agent a goal with independent subtasks. `delegate_team` sends those subtasks in parallel, waits for the recorded member outcomes, and returns them to the primary agent for synthesis. The configured Hermes `/v1/chat/completions` endpoint must support the client-provided function tools for this chat-driven path. Manual HQ assignment uses ordinary completion requests.

Two team runs can execute at once, with one active turn per specialist shared across regular chat and delegated work. Team runs have a five-minute deadline by default. Set `HERMES_ADAPTER_TEAM_TIMEOUT_MS` to an integer from 100 through 1,200,000 to override it. The adapter closes pending upstream HTTP requests on timeout or cancellation, and parent chat cancellation also stops its pending assignments. A provider may have already performed work when the request closes.

## Gateway methods

| Method | Parameters | Result |
| --- | --- | --- |
| `team.runs.start` | `idempotencyKey`, `goal`, `assignments` with unique `{ agentId, task }` | `{ run }` |
| `team.runs.list` | Optional `limit` up to 20 | `{ runs }` containing recent summaries |
| `team.runs.get` | `runId` | `{ run }` containing member outcomes and responses |
| `team.runs.wait` | `runId`, optional `timeoutMs` up to 25,000 | `{ run }` when the team finishes or the wait expires |
| `team.runs.cancel` | `runId` | `{ run }` with current status after requesting cancellation |

Use the same idempotency key and payload when retrying a submission. The adapter durably records the team and its member IDs before issuing requests. A repeated key and changed payload returns a conflict. After a restart, unfinished members appear as interrupted and completed member results remain available. An interrupted assignment may have reached the provider, so review its outcome before intentionally starting replacement work with a new key. Agent-specific session settings and the adapter’s existing approval handling apply to team turns.

The HQ panel keeps an uncertain submission available for retry while connected to the same adapter instance. Replacing or restarting the adapter clears that form. Check the persisted recent runs on the connected adapter before resubmitting a goal.

## Donor references

- Team assignment, busy tracking, wait and lifecycle design. [6dc5658](https://github.com/satset19/Hermes3D/commit/6dc56588921bc3b9a6db7f64457bb9840461f1ff)
- Adapter integration and lifecycle tracking. [7434db9](https://github.com/satset19/Hermes3D/commit/7434db918b76e43a9389a88149b0c08031ad067f)
- Stream cancellation and preserving turn state across restarts. [5a6a3f6](https://github.com/satset19/Hermes3D/commit/5a6a3f66b729a53ba65be9dbde81ec7f7048432c)
