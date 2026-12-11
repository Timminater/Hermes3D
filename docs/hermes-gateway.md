# Hermes Gateway Adapter

> **Connecting to a `hermes-agent` backend?** Use the direct path instead — it
> speaks that backend's JSON-RPC gateway from inside the Studio server, so no
> adapter process runs anywhere. See
> [`hermes-agent-tailscale.md`](hermes-agent-tailscale.md). This page covers the
> older adapter path, which is still what the Hermes HTTP API integration uses.

Hermes3D runs against the Hermes HTTP API by using the bundled adapter in
[`server/hermes-gateway-adapter.js`](../server/hermes-gateway-adapter.js).

It uses the runtime seam in Studio while Hermes is exposed through a
Hermes3D-compatible WebSocket adapter.

## Architecture

```text
Browser UI <-> Studio runtime/client <-> Hermes gateway adapter <-> Hermes HTTP API
```

The frontend keeps using the Hermes3D gateway protocol. The Hermes adapter
translates that protocol into Hermes HTTP calls and streams the results
back as gateway events.

## Quick start

### 1. Start Hermes

Start your Hermes API server. The default expected endpoint is:

```text
http://localhost:8642
```

### 2. Configure environment

Copy `.env.example` to `.env` and set the Hermes values:

```env
NEXT_PUBLIC_GATEWAY_URL=ws://localhost:18789

HERMES_API_URL=http://localhost:8642
HERMES_API_KEY=
HERMES_ADAPTER_PORT=18789
HERMES_ADAPTER_STATE_DIR=
HERMES_MODEL=hermes
HERMES_AGENT_NAME=Hermes
```

### 3. Start Hermes3D and the adapter

In separate terminals:

```bash
npm run hermes-adapter
npm run dev
```

Then open `http://localhost:3000` and connect to:

```text
ws://localhost:18789
```

In the connect screen, select `Hermes backend`. Hermes3D will persist that
selection in Studio settings and show `Hermes` as the active backend once
the adapter hello response is received.

### 4. Remote Hermes on another machine

The adapter and Hermes3D do not have to run where Hermes runs. Pick whichever
side of the link you would rather keep private.

**Adapter next to Hermes3D.** Only the Hermes HTTP API crosses the network, and
nothing extra runs on the Hermes host:

```text
Browser <-> Studio <-> adapter (localhost:18789) <-> Hermes HTTP API (remote:8642)
```

Bind the Hermes API to the tailnet on the Hermes host, then on the Hermes3D
machine set `HERMES_API_URL` to the remote address and connect to
`ws://localhost:18789`.

**Adapter next to Hermes.** The gateway protocol crosses the network, so the
adapter needs to be published. Keep it on loopback and expose it with Tailscale
Serve, then connect to `wss://<tailnet-host>` with no port. Full walkthrough in
[`TUTORIAL.md`](../TUTORIAL.md).

With this adapter, do not point the gateway URL at port `9119`. That is the
hermes-agent dashboard's JSON-RPC endpoint, not a Hermes3D gateway, and the two
protocols are not compatible. See the troubleshooting section of the tutorial.

To talk to that JSON-RPC endpoint on purpose, switch the backend to
**Hermes Agent (direct)** and follow
[`hermes-agent-tailscale.md`](hermes-agent-tailscale.md) for compatible listeners
and deployment token setup. The native bridge authenticates each upgrade with a
single-use WebSocket ticket.

### 5. Optional all-in-one local startup

The repo also includes:

```bash
bash scripts/hermes3d-start.sh
```

The helper resolves the checkout from the script location, selects the
standalone adapter for the Studio server it launches, and opens the browser
after Studio reports healthy. If Studio requires sign-in, the readiness check
uses the configured access token and keeps the returned cookie in memory.

## What this adapter supports

- Manage the standalone agent roster, virtual role files, session settings and chat history.
- Use a local OpenAI-compatible chat completions endpoint. Model IDs retain slashes and colons. Model changes to an ID other than `HERMES_MODEL` require confirmation from `/v1/models`.
- Stream text and Hermes tool activity. Chat sends with the same idempotency key and payload use the existing run. Each agent can run one turn at a time, including delegated turns.
- Resolve a published Hermes approval using the upstream run and request IDs. Studio shows the choices that the backend offers. Hermes waits for the response in the existing run and owns permanent approvals and command policy.

Use the direct native gateway for backend profile files, skill installation and activation, scheduled cron execution, native tasks, and backend configuration changes. The standalone adapter's role files are local virtual files. Its assembled prompts use those role files and conversation history. The upstream endpoint controls any skills or tools it loads itself.

## Hermes orchestration tools

The main Hermes agent acts as an orchestrator with these tools:

| Tool | Description |
|---|---|
| `spawn_agent` | Create a specialist sub-agent |
| `delegate_task` | Send work to a specific agent |
| `list_team` | List active agents, names, and roles |
| `configure_agent` | Update agent name, role, instructions, or settings |
| `dismiss_agent` | Remove an agent from the team |
| `read_agent_context` | Read another agent's recent conversation history for coordination |

Sub-agents appear in the office as separate characters and keep their
own conversation state.

## Persistence

The standalone adapter saves its roster, role files, session settings, chat history and run receipts in `hermes3d-adapter-state.json`. Set `HERMES_ADAPTER_STATE_DIR` to choose the directory. The default is `$HOME/.hermes`. The adapter imports `$HOME/.hermes/hermes3d-history.json` on first use and retains it as a migration backup. It also reads version 1 standalone snapshots, preserving their stored cron definitions for recovery. Corrupt snapshots are moved aside with a `.corrupt-…` suffix. An unsupported version prevents startup so a newer snapshot can be reopened with a compatible adapter.

Each acknowledged mutation writes one complete snapshot using a mode `0600` temporary file, file fsync and atomic rename. On POSIX, the adapter fsyncs the containing directory before acknowledging the mutation and syncs parent directories created at startup. On local filesystems and storage that honor fsync, this protects acknowledged snapshots against process crashes and power loss. Windows provides the file fsync and rename without the directory fsync, so an acknowledged rename can be lost on power failure. Temporary files left by a process interrupted before rename are discarded on startup. A run interrupted during an upstream request retains its receipt and requires a deliberate new send after the operator checks the conversation history.

Run one adapter per state directory. The writer lock covers processes sharing the same local pipe or socket namespace. If several containers can mount the same volume, assign the volume to a single adapter. On platforms using the loopback writer lock, a TCP port collision can prevent startup. Separate adapters should use separate state directories.

To run the standalone command in the production image, set `HERMES_ADAPTER_STATE_DIR=/app/state/standalone`, mount writable storage at `/app/state` for the image's `node` user, and override the command with `node server/hermes-gateway-adapter.js`. Set `HERMES_ADAPTER_HOST` and `HERMES_ADAPTER_TOKEN` when Studio connects over a container network. Studio uses its own `HERMES_STATE_DIR` for Studio settings.

## When to use demo mode instead

If you only want to see the office boot without installing Hermes, use:

```bash
npm run demo-gateway
npm run dev
```

That starts a bundled mock gateway for a no-framework Hermes3D demo. Both
adapters default to port `18789`, so run only one of them at a time.
