# Connect Hermes3D to a remote hermes-agent over Tailscale

This is the **direct** path: Studio talks to a `hermes-agent` backend's JSON-RPC
gateway itself, with no adapter process anywhere. It replaces the older
adapter walkthrough in [`TUTORIAL.md`](../TUTORIAL.md) when your backend is
`hermes-agent`.

Two machines are involved:

- **Machine A** — the Hermes host, where `hermes-agent` and your profiles live.
- **Machine B** — wherever you run Hermes3D and open the browser.

```text
Browser <-> Studio server (Machine B) <-> Tailscale <-> hermes serve (Machine A)
                     |                                        |
             JSON-RPC bridge, in-process              bound to 127.0.0.1
```

## Why Machine A has to run something

Hermes3D is only a viewer — it has no agent of its own. Something on Machine A
must be listening or there is nothing to connect to. The goal is not "run
nothing," it is "start it once and never think about it again," which
[step 4](#4-keep-it-running) covers.

You may already run `hermes dashboard` on Machine A. Studio can't reuse it:
a dashboard bound to a public address is *gated*, and in gated mode a WebSocket
upgrade requires a single-use ticket minted from a browser login. A loopback
bind accepts a plain session token instead, which is what makes the
zero-login setup below possible.

---

## Machine A — the Hermes host

### 1. Pin a session token

This is the shared secret between the two machines. Generate one and store it
in `~/.hermes/.env` under a **dedicated name**, then hand it to the backend on
its command line in [step 2](#2-start-the-backend-on-loopback):

```bash
echo "HERMES3D_OFFICE_TOKEN=$(openssl rand -hex 32)" >> ~/.hermes/.env
grep HERMES3D_OFFICE_TOKEN ~/.hermes/.env   # copy this for Machine B
```

Pinning the token matters. Leave it unset and `hermes serve` invents a fresh
random one on every start, so Studio's saved token stops matching after each
restart.

> **Do not pin `HERMES_DASHBOARD_SESSION_TOKEN` itself.** That is the variable
> the backend reads, so pinning it looks like the obvious shortcut — but Hermes
> loads `~/.hermes/.env` with `override=True`, which forces the value on *every*
> backend started on this machine. The Hermes desktop app mints a fresh token
> per launch for the backend it spawns; the pin overrides it, the app's own
> gateway then rejects the app, and it dies at boot with "the WebSocket
> (/api/ws) rejected the session token". A dedicated name avoids the collision:
> only the command below opts into it.

If you use profiles, `.env` is per-profile — write it to the `HERMES_HOME` of
the profile you intend to serve.

### 2. Start the backend on loopback

```bash
HERMES_DASHBOARD_SESSION_TOKEN="$HERMES3D_OFFICE_TOKEN" \
  hermes serve --host 127.0.0.1 --port 9120 --skip-build
```

An inline assignment is not overridden by `.env`, because the pinned name there
is different. Read the value straight out of the file if your shell has not
exported it:

```bash
HERMES_DASHBOARD_SESSION_TOKEN="$(grep '^HERMES3D_OFFICE_TOKEN=' ~/.hermes/.env | cut -d= -f2)" \
  hermes serve --host 127.0.0.1 --port 9120 --skip-build
```

Notes:

- Keep `--host 127.0.0.1`. Binding to the tailnet address directly would turn
  on the login gate and break token auth. `hermes serve --help` says the same
  thing: *"Bind 127.0.0.1 + tunnel to keep it local."*
- Port `9120` is just an example. Use anything free — avoid `9119` if you also
  run `hermes dashboard`, since that is its default.
- `--skip-build` skips the web UI build. `serve` is headless and never shows a
  browser UI, so the build is wasted work here.
- `hermes serve --status` lists running servers. `hermes serve --stop` stops
  **all** Hermes web servers on the machine, not just this one.

### 3. Publish it on the tailnet

```bash
tailscale serve --yes --bg --https=10000 http://127.0.0.1:9120
tailscale serve status
```

Pick a `--https` port that is actually free on the tailnet host. `443` is the
natural choice, but if something else already answers there — another reverse
proxy, an unrelated service — the upgrade request never reaches Hermes and you
get a confusing `401`. `10000` and `8443` are the usual alternates.

Verify the tunnel end to end before touching Machine B:

```bash
curl -s -H "Host: localhost" https://<machine-a>.<tailnet>.ts.net:10000/api/status
```

You want JSON back. An **empty response with the port still open** means
Tailscale Serve is configured but the backend behind it is gone — the usual
cause is that `hermes serve` was stopped.

### 4. Keep it running

Without this, closing the terminal or rebooting takes the office offline.

Both units read the token out of `~/.hermes/.env` at launch, so the secret
stays out of your service definitions and out of `ps`.

**macOS (launchd).** Save as
`~/Library/LaunchAgents/dev.hermes3d.serve.plist`, substituting the output of
`command -v hermes` for the program path:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.hermes3d.serve</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>HERMES_DASHBOARD_SESSION_TOKEN="$(grep '^HERMES3D_OFFICE_TOKEN=' "$HOME/.hermes/.env" | cut -d= -f2)" exec /opt/homebrew/bin/hermes serve --host 127.0.0.1 --port 9120 --skip-build</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>/tmp/hermes-serve.log</string>
</dict>
</plist>
```

```bash
launchctl load ~/Library/LaunchAgents/dev.hermes3d.serve.plist
```

**Linux (systemd user unit).** Save as
`~/.config/systemd/user/hermes-serve.service`:

```ini
[Unit]
Description=Hermes backend for Hermes3D
After=network-online.target

[Service]
ExecStart=/bin/sh -c 'HERMES_DASHBOARD_SESSION_TOKEN="$(grep "^HERMES3D_OFFICE_TOKEN=" %h/.hermes/.env | cut -d= -f2)" exec %h/.local/bin/hermes serve --host 127.0.0.1 --port 9120 --skip-build'
Restart=always

[Install]
WantedBy=default.target
```

```bash
systemctl --user enable --now hermes-serve
loginctl enable-linger "$USER"   # keeps it up when you are not logged in
```

Tailscale Serve settings persist across reboots on their own once set with
`--bg`, so step 3 does not need repeating.

---

## Machine B — the Hermes3D host

```bash
git clone https://github.com/iamlukethedev/Hermes3D.git hermes3d
cd hermes3d && npm install && cp .env.example .env && npm run dev
```

Open `http://localhost:3000` and fill in the connect screen:

| Field | Value |
|---|---|
| Backend | **Hermes Agent (direct)** |
| Gateway URL | `wss://<machine-a>.<tailnet>.ts.net:10000` |
| Token | the token from step 1 |

Give the **server root**, not `/api/ws` — Studio appends the path itself. Use
`wss://`, because Tailscale Serve terminates TLS.

To preconfigure it instead of using the UI, set these in `.env`:

```env
HERMES3D_GATEWAY_ADAPTER_TYPE=hermes-agent
HERMES3D_GATEWAY_URL=wss://<machine-a>.<tailnet>.ts.net:10000
HERMES3D_GATEWAY_TOKEN=<your-token>
```

You should land in the office with one character per `hermes-agent` profile.

The kanban desk works out of the box: it shows the backend's built-in
`hermes kanban` board over the same connection and token — nothing to
install. Moving a card writes the matching status back to Hermes (dragging
toward **Working** queues the task as `ready`; the dispatcher is the only
thing allowed to mark it `running`).

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `wrong version number` / `EPROTO` | `wss://` against a plaintext port | Use the port you passed to `--https`, not the `hermes serve` port |
| Gateway closes, HTTP `403` | Token mismatch | Studio's token must equal the one the backend started with. If it worked until a restart, the token was never pinned — see [step 1](#1-pin-a-session-token) |
| The Hermes **desktop app** stops starting | `HERMES_DASHBOARD_SESSION_TOKEN` pinned in `~/.hermes/.env` overrides the token the app minted for its own backend | Rename that line to `HERMES3D_OFFICE_TOKEN` — see [step 1](#1-pin-a-session-token) |
| Gateway closes, HTTP `401` | Pointed at a gated server | You are hitting `hermes dashboard` (public bind) rather than the loopback `hermes serve`. Gated servers reject `?token=` entirely |
| Port open, empty response | Backend stopped | `hermes serve --status` on Machine A; see [step 4](#4-keep-it-running) |
| `400 Invalid Host header` | Tailscale forwards the tailnet hostname to a loopback-bound server | Handled automatically — Studio retries with `Host: localhost`. Seeing it means you are on an older build |
| Connects, only one agent | Backend has one profile | Each `hermes-agent` profile becomes one office character |

For a live check of what Machine A is exposing:

```bash
curl -s -H "Host: localhost" https://<machine-a>.<tailnet>.ts.net:10000/api/status
```

`auth_required: false` confirms you reached the loopback server through the
tunnel, which is the configuration token auth needs.

---

## Security notes

- The session token is a bearer credential for your whole agent. Treat it like
  an API key: never commit it, and rotate it by restarting with a new value.
- Nothing here is exposed to the public internet. `hermes serve` binds to
  loopback, and Tailscale Serve publishes only inside your tailnet.
- Anyone on your tailnet who learns the token can reach the backend. Use
  Tailscale ACLs if your tailnet has members who should not have access.

## Native Kanban, cron and profile files

Hermes Agent owns the profile roster, Kanban cards, cron jobs and skills. Hermes3D uses the same native origin for JSON-RPC and the REST calls below. The REST client sends the configured session credential in the `X-Hermes-Session-Token` header. The standalone adapter and demo use their own data and cannot edit files on this backend.

### Kanban and worker activity

Enable the native Hermes Kanban dashboard plugin. Studio pins the native current board for each connection. Task IDs include the board, so updates and deletion keep their board even if Hermes switches its current board. Reconnect to load a different current board. New cards enter triage unless explicitly scheduled for dispatch. Delete Task asks for confirmation because native deletion also removes associated board records. Native errors remain visible in Kanban.

The bridge shares a read-only worker watcher among tabs with the same authenticated backend. The default interval is 15 seconds. Set `HERMES3D_KANBAN_ACTIVITY_INTERVAL_MS=0` on Studio to disable it. Other values are limited to 2–60 seconds. Each poll scans up to 12 running boards and 256 workers per board. A worker feed outage preserves the last observation until the lease expires. The separate office bridge plugin relays external activity on its own lifecycle stream and also gives busy observations a bounded lease.

Hermes3D sends a stable operation ID to native Kanban and retains unresolved IDs in the browser, including the original board. The Node bridge coalesces concurrent retries within a process. It also checks native board rows for the operation ID, including archived rows, before retrying. This relies on a native Kanban release that persists and returns `idempotency_key`. Changing the backend origin, removing a card or deleting browser state can end the ability to match earlier attempts.

### Cron

The native bridge reads each requested profile through `/api/cron/jobs?profile=…`. It verifies ownership by canonical job ID before mutation and rejects ambiguous IDs and incomplete ownership checks. A same-ID job copied between profiles is ambiguous for the native REST mutation surface. Resolve the duplicate in Hermes before editing or running that ID here. The bridge checks the backend response and reads the selected profile again to confirm the mutation. The upstream REST API lacks an atomic cross-profile ownership precondition, so do not simultaneously migrate or restore its cron stores while acting on those jobs in Studio.

Cron supports isolated agent prompts, absolute run times, whole-minute intervals and cron expressions. Daily wall-clock schedules use an IANA timezone. The bridge rejects a schedule anchored to multi-day intervals and cron jobs targeting an existing chat. With no delivery target, the result stays in Hermes native cron output. Start the intended profile's Hermes scheduler to execute its schedule. Run Now calls the real native trigger and can take up to 120 seconds.

The native cron API has no client operation ID. Before sending a create or run request, Studio durably reserves the browser's ID in `$HERMES_STATE_DIR/hermes3d/native-cron-receipts` using a private receipt file. The file and its parent directory are synced on supported POSIX filesystems. Receipts store hashes and confirmed native IDs, while Hermes retains the job and its output. Across Studio restarts, a completed receipt can answer the same operation and a pending receipt blocks another submission. On an uncertain result, refresh the job list or check native run history before making a new attempt. Keep the receipt directory on persistent local storage if Studio runs in a container. Independent Studio installations and users issuing different operation IDs may still submit distinct operations. Windows syncs receipt files, while parent-directory sync is available on POSIX.

### Profile file editing

Install the bundled `plugins/hermes3d-profile-files` directory from this repository on the **Hermes Agent host** in the launch profile's `$HERMES_HOME/plugins/`. The Studio image does not install code into remote Hermes. For a manually managed Hermes installation, copy the folder and enable it in the launch profile config, preserving your existing plugin settings:

```yaml
plugins:
  enabled:
    - hermes3d-profile-files
```

Restart the Hermes listener, then reconnect Studio. Use the native Hermes plugin mode `in_process` on Linux or macOS. The extension requires POSIX directory descriptors and authenticated native routes. It rejects hosted-forwarded requests because those requests do not preserve a verified profile principal. The installation was exercised against Hermes Agent `9c2fd4d5c0dd36e9c31ede2bb1bae7f05b1bb132`.

The extension allows `AGENTS.md`, `SOUL.md`, `IDENTITY.md`, `TOOLS.md`, `HEARTBEAT.md`, `memories/USER.md` and `memories/MEMORY.md` for the exact selected profile. It rejects traversal, symbolic links, hard links and oversized or non-UTF-8 files. A write uses a private temporary file and an atomic replacement inside the open profile directory. Both the write and independent readback must confirm the same content. Without the extension, Studio reports native file actions unavailable and does not send writes to the older SOUL or generic filesystem APIs.

Native skill enablement uses the chosen profile's native skill configuration. Studio checks the reported state before and after the toggle. Disabled entries are ineligible, and native Hermes manages which skills enter the prompt. Native packaged installs, dependency installs, removals and API-key configuration require the Hermes skill manager. Studio does not spawn a helper profile to change remote files.
