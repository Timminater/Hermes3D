# Security Policy

## Reporting A Vulnerability

Please do not open public GitHub issues for security vulnerabilities.

Preferred path:

- If the repository host exposes private vulnerability reporting or GitHub Security Advisories for this repo, use that path first.

Fallback path:

- If no private reporting channel is available, open a minimal public issue requesting a private contact channel and do not include exploit details, tokens, or proof-of-concept payloads in that issue.

When reporting a vulnerability, include:

- A clear description of the issue.
- Impact and affected areas.
- Reproduction steps or a proof of concept.
- Any suggested mitigation if you have one.

We aim to acknowledge reports promptly, investigate them, and coordinate a fix and disclosure timeline with the reporter.

## Current Security Limitations

- Studio gateway settings are stored on disk in plaintext under the local Hermes state directory (`~/.hermes/hermes3d/settings.json`).
- The server exposes gateway URLs and token-configured flags to the browser. The Studio proxy supplies stored upstream credentials.
- Studio uses a shared access token and a process-scoped session signing key. Sign-in requires a new session cookie after a restart.

## Scope

Please report issues related to:

- Authentication or access-control bypasses.
- Secret handling or token exposure.
- Remote code execution or privilege escalation paths.
- Unsafe filesystem, proxy, or network behavior.
- Dependency vulnerabilities that materially affect this project.

## Deployment Notes

- In production, set `UPSTREAM_ALLOWLIST` for the Studio gateway proxy.
- In production, set `CUSTOM_RUNTIME_ALLOWLIST` if you use `/api/runtime/custom`. If unset, it falls back to `UPSTREAM_ALLOWLIST`.
- Empty allowlists are intended for local development only.
- Access-token sign-in takes place at `/studio-login`. Use HTTPS for remote access. The login form sends credentials in the POST body, and the session cookie is HttpOnly, SameSite=Lax, and Secure over HTTPS.
- Enable `TRUSTED_PROXY=1` only behind a reverse proxy you control. Restrict direct access to Studio and configure the proxy to overwrite the forwarded protocol and provide the immediate client address.
