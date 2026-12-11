# Showing outside conversations in the office

Hermes3D is a visualiser, not a chat client. When you talk to your agents
somewhere else — the Hermes desktop app, the TUI, the CLI — the office has no
way to know it happened, so the characters keep working at their desks while a
group chat scrolls past on another screen.

This optional plugin closes that gap. Install it into your backend and the
office reacts to conversations you have anywhere: the agents that replied walk
away from their desks, gather in a circle, face each other, and take turns
talking while the huddle lasts.

It is observation only. The plugin never changes a turn, never delays one, and
never adds a tool — so it costs nothing in prompt tokens and cannot break a
conversation. If the office is closed, or the backend is not reachable, it
silently does nothing.

## Requirements

- The `hermes-agent` backend, connected to Hermes3D through the **Hermes Agent
  (direct)** backend type. See
  [`hermes-agent-tailscale.md`](hermes-agent-tailscale.md) for that setup.
- A gated Hermes listener that supports `POST /api/auth/ws-ticket` and the
  `/api/pub` and `/api/events` routes. The two event clients each mint an
  unnamed one-use ticket and offer it in the WebSocket handshake. The
  loopback Webapp gateway ticket is scoped to chat and cannot open the event bus.
- The deployment session credential for that listener. Set
  `HERMES3D_OFFICE_TOKEN` in the publisher's environment or in the default
  Hermes home's private `.env`. Use the same credential in Hermes3D's native
  gateway token setting. Scope `HERMES_DASHBOARD_SESSION_TOKEN` to the
  native listener process, as shown in the [native setup](hermes-agent-tailscale.md).

## Install

Run the installer from your Hermes3D checkout, on the machine that runs the
backend:

```bash
./plugins/hermes3d-office-bridge/install.sh
```

Then restart anything already running an agent so the plugin loads — the
native listener and, if it is open, the desktop app. A process that
started before the install keeps the old plugin state until it restarts.

Plugins are scoped to a `HERMES_HOME`, and every Hermes profile has its own, so
a plugin installed only in the default home stays silent for every other agent.
The installer copies the plugin into the default home **and each profile**, and
enables it in all of them. Re-running it is safe.

Check it landed:

```bash
hermes plugins list | grep hermes3d          # default home
hermes -p <profile> plugins list | grep hermes3d
```

Both should report `enabled`.

To remove it:

```bash
./plugins/hermes3d-office-bridge/install.sh --uninstall
```

## How it works

```
desktop app / TUI / CLI
        │  you send a group message
        ▼
   hermes-agent  ── post_llm_call ──▶  plugin  ──▶  ws://127.0.0.1:9119/api/pub
                                                            │  channel: hermes3d
                                                            ▼
Hermes3D server  ◀── ws://…/api/events ── dashboard event bus
        │  office.speech
        ▼
    the office     agents gather into a circle
```

The reason a plugin is needed at all: message events on the JSON-RPC gateway go
only to the client that submitted the prompt. An office watching from the
outside sees session activity but never the text, so it cannot tell who spoke.
The plugin republishes each finished turn on the dashboard's event bus, which
fans out to every subscriber.

A published frame carries the profile that spoke, the reply text, the session
id, and a timestamp:

```json
{
  "v": 1,
  "kind": "agent.turn",
  "profile": "pr-reviewer",
  "text": "Good morning! I'm here too.",
  "sessionId": "…",
  "platform": "tui",
  "atMs": 1750000000000
}
```

`profile` is the agent identity — Hermes3D names each character after the
backend profile it represents, so the two line up without a lookup table. A
frame naming a profile the office does not show is ignored.

## What you see in the office

Two or more agents replying inside the same ~25 second window count as a
conversation. When that happens:

- Everyone involved drops what they were doing and walks over, faster than a
  normal stroll, to a circle laid out on free floor near the middle of the
  group.
- On arrival they stand facing the centre and the speaking turn rotates around
  the circle, so the chatter bubbles alternate instead of everyone talking at
  once. A soft murmur plays while any huddle is active (browsers need one click
  on the page before audio is allowed).
- The huddle holds for at least 45 seconds so nobody dissolves it while a
  distant participant is still walking, and it keeps extending while the
  conversation continues. It breaks up once the talking stops.

An agent is only ever in one huddle. If a wider conversation forms, the smaller
one it absorbed is retired rather than left to compete for the same agents.

A standup meeting outranks a huddle: while one is gathering or running, agents
go to the meeting room instead.

## Configuration

By default the publisher uses a loopback connection to the native listener.
For a different configured listener, set its host, port and TLS policy in `~/.hermes/config.yaml`:

```yaml
plugins:
  entries:
    hermes3d-office-bridge:
      settings:
        host: 127.0.0.1
        port: 9119
        channel: hermes3d
        secure: false
```

Use `secure: true` for a TLS listener. The channel must match the Hermes3D
subscriber, which defaults to `hermes3d`.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Nothing happens when you chat | Plugin not loaded | Restart the backend after installing; check `hermes plugins list` |
| Works for one agent, not the others | Installed in the default home only | Re-run `install.sh`, which covers every profile |
| Warning about the session token at install | Publisher credential is missing | Set `HERMES3D_OFFICE_TOKEN` and restart |
| Event ticket request returns HTTP 401 or 404 | Ungated listener, wrong credential or unsupported native version | Use a gated ticket-capable native listener and verify the configured deployment session credential |
| Still silent with everything enabled | A stale `HERMES3D_OFFICE_TOKEN` exported in the shell that started the backend overrides the pinned one | `unset` it, or start the backend from a clean shell |
| One agent replies but no circle forms | A conversation needs two speakers | Ask a question the whole group answers |
| Agents gather but the office is silent | Browser audio is locked until you interact | Click once anywhere on the page |
