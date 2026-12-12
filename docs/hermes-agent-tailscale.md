# Connect Hermes3D to native Hermes Agent

Select **Hermes Agent (direct)** to connect the Hermes3D server to the native Hermes JSON-RPC gateway. Hermes owns its profiles, saved sessions, cron jobs and Kanban tasks. The in-process bridge translates the protocol for the browser.

## Choose a native listener

| Hermes listener | JSON-RPC | Optional office event bus |
| --- | --- | --- |
| Gateway Webapp on loopback | Supported with a Webapp gateway ticket | Requires a gated listener |
| Gated Gateway Webapp | Supported with a Webapp gateway ticket | Supported with its own gated ticket |
| Gated `hermes serve` | Supported with a dashboard auth ticket | Supported with its own gated ticket |
| Ungated `hermes serve` | Upgrade to a ticket-capable listener | Requires a gated listener |

These contracts were checked against NousResearch/hermes-agent commit `9c2fd4d5c0dd36e9c31ede2bb1bae7f05b1bb132`. Start the Hermes gateway on the host that owns your profiles. For a local setup, enable its Webapp in your Hermes configuration and use a loopback listener:

```yaml
webapp:
  enabled: true
  host: 127.0.0.1
  port: 9119
```

Provision a deployment session token for this process. Keep the token file readable only by the service account. Hermes accepts `HERMES_DASHBOARD_SESSION_TOKEN=file:<absolute-path>` on supported versions:

```bash
umask 077
mkdir -p "$HOME/.config/hermes3d"
openssl rand -hex 32 > "$HOME/.config/hermes3d/native-session-token"
HERMES_DASHBOARD_SESSION_TOKEN="file:$HOME/.config/hermes3d/native-session-token" \
  hermes gateway run
```

Provision the token once and reuse the file on restart. Scope the environment variable to this service so a separately launched Hermes Desktop can provision its own token. On gated Hermes surfaces, keep the deployment session-token auth provider enabled in `dashboard.session_token_auth.enabled`.

## Connect over Tailscale

For a remote setup, configure the same HTTPS URL on the Hermes listener and on the reverse proxy. An explicitly configured non-loopback public name gates Hermes even while the process binds to loopback. For Gateway Webapp set `webapp.public_url`. For `hermes serve` set `dashboard.public_url`.

```yaml
webapp:
  enabled: true
  host: 127.0.0.1
  port: 9119
  public_url: https://<hermes-host>.<tailnet>.ts.net
```

Publish the HTTPS route only to your tailnet. Preserve the configured Host, the `X-Hermes-Session-Token` HTTP header, the WebSocket upgrade and `Sec-WebSocket-Protocol`. Keep the tailnet ACL limited to the intended clients.

On the Hermes3D host, enter the native listener address in **Gateway URL** and paste the deployment credential into **Token**. Use `https://` or `wss://` for a remote connection. To configure it on the server, set:

```dotenv
HERMES3D_GATEWAY_ADAPTER_TYPE=hermes-agent
HERMES3D_GATEWAY_URL=wss://<hermes-host>.<tailnet>.ts.net
HERMES3D_GATEWAY_TOKEN=<deployment-session-token>
UPSTREAM_ALLOWLIST=<hermes-host>.<tailnet>.ts.net
```

The production server checks the upstream hostname against `UPSTREAM_ALLOWLIST`. The Studio access credential controls browser access to Hermes3D independently of the native deployment credential.

## Ticket exchange and migration

Hermes3D sends `X-Hermes-Session-Token` on `POST /api/webapp/socket-ticket?socket=gateway`. When that route is unavailable, the bridge tries gated `POST /api/auth/ws-ticket`. Each `/api/ws` dial uses a fresh ticket in the offered `hermes-gateway-v1` and `hermes-gateway-ticket.<ticket>` subprotocols. The optional event subscriber and publisher mint separate unnamed gated tickets. See [the office conversation bridge](office-conversation-bridge.md).

Remove any saved `?token=`, `?ticket=` or user information from the Gateway URL. Keep the credential in **Token**. If the old connection depended on `hermes serve` on ungated loopback, use the loopback Gateway Webapp for JSON-RPC or intentionally configure a gated listener for the event bus. For an existing reverse proxy, set the exact public URL on Hermes and preserve Host. A Host refusal is reported directly.

## Verify the connection

Run `npm run doctor -- --profile hermes-agent` with the effective Hermes3D settings. The native check waits for `gateway.ready` through the same authenticated client. It reports whether a token is configured while omitting its value. In Hermes3D, confirm the office shows the expected native profiles and the Kanban board and cron controls reflect the backend's capabilities.

| Symptom | Check |
| --- | --- |
| HTTP 401 while minting | Confirm the deployment token and session-token auth provider. An ungated `hermes serve` cannot mint the gated ticket. |
| HTTP 403 while upgrading | Check the exact native public URL and proxy headers. Connect again to mint a fresh ticket. |
| TLS protocol error | Point to the HTTPS proxy port or use the loopback listener's HTTP address. |
| Chat connects and the office event feed is quiet | Verify that `/api/auth/ws-ticket` is supported and the office publisher is enabled in the speaking profiles. |
