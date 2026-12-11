"""Publish finished agent turns so a Hermes3D office can visualise them.

Hermes3D renders each backend profile as a character at a desk. To show who is
talking — and to gather the speakers into a conversation circle — the office
needs to know when an agent replied and what it said. Message events on the
JSON-RPC gateway are delivered only to the client that submitted the prompt, so
an office watching from the outside sees nothing when you chat somewhere else.

This plugin closes that gap from inside the backend. It observes every finished
turn through ``post_llm_call`` and republishes a small frame on the dashboard's
event bus, which fans out to any subscriber. Chat wherever you like — the
desktop app, the TUI, the CLI — and the office animates it.

Install it into each profile you want on screen; plugins are scoped to a
``HERMES_HOME``, so a profile without it stays silent. See ``install.sh``.

Observation only: the hook never mutates the turn, never blocks it, and
swallows its own failures.
"""

from __future__ import annotations

import atexit
import logging
import threading
import time
from typing import Any, Optional
from ipaddress import IPv6Address
from urllib.parse import urlencode, urlunsplit
from uuid import uuid4

from .publisher import OfficePublisher

_log = logging.getLogger(__name__)

FRAME_VERSION = 1

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 9119
DEFAULT_CHANNEL = "hermes3d"

# The office shows a short preview, not a transcript. Truncating keeps a long
# answer from dominating the event bus.
MAX_TEXT_CHARS = 2_000

_publisher: Optional[OfficePublisher] = None
_activity_lock = threading.Lock()
_active_turns: dict[tuple[str, str], tuple[str, float]] = {}
_activity_stop = threading.Event()
_MAX_ACTIVE_TURNS = 128
_ACTIVITY_TTL_S = 20 * 60



def build_turn_frame(
    *,
    profile: str,
    text: str,
    session_id: str = "",
    platform: str = "",
    at_ms: Optional[int] = None,
) -> dict:
    """Build the wire frame for one finished turn.

    ``profile`` is the agent identity: Hermes3D names each character after the
    backend profile it represents, so the two line up without a lookup table.
    """
    body = (text or "").strip()
    if len(body) > MAX_TEXT_CHARS:
        body = body[:MAX_TEXT_CHARS].rstrip() + "…"
    return {
        "v": FRAME_VERSION,
        "kind": "agent.turn",
        "profile": profile or "",
        "text": body,
        "sessionId": session_id or "",
        "platform": platform or "",
        "atMs": int(at_ms if at_ms is not None else time.time() * 1000),
    }


def build_publish_url(*, host: str, port: int, channel: str, secure: bool = False) -> str:
    """Keep the deployment token out of the publisher URL."""
    hostname = host.strip()
    if ":" in hostname:
        hostname = f"[{IPv6Address(hostname.removeprefix('[').removesuffix(']'))}]"
    elif not hostname or any(c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-" for c in hostname):
        raise ValueError("Invalid Hermes event publisher host")
    if not 0 < port <= 65535:
        raise ValueError("Invalid Hermes event publisher port")
    return urlunsplit(("wss" if secure else "ws", f"{hostname}:{port}", "/api/pub", urlencode({"channel": channel}), ""))


def _default_home_token(key: str) -> str:
    """Read ``key`` out of the default home's ``.env``.

    Profiles each get their own ``HERMES_HOME`` and their own ``.env``, so a
    profile-scoped process never sees a token pinned in the default home. That
    matters here because this token is not profile-level config: it identifies
    the one office backend every profile on the machine publishes to. Asking
    users to copy the same secret into five ``.env`` files would be worse.
    """
    from pathlib import Path

    try:
        from hermes_constants import get_default_hermes_root

        root = Path(get_default_hermes_root())
    except Exception:
        root = Path.home() / ".hermes"

    try:
        for line in (root / ".env").read_text(encoding="utf-8").splitlines():
            name, sep, value = line.partition("=")
            if sep and name.strip() == key:
                return value.strip().strip("'\"")
    except OSError:
        pass
    return ""


def _resolve_token() -> str:
    """The office backend's session token, which is a secret and lives in env.

    Pin it in ``~/.hermes/.env`` as ``HERMES3D_OFFICE_TOKEN`` — an unpinned
    backend mints a random one per start, which no subscriber can know.

    The office backend's own token variable, ``HERMES_DASHBOARD_SESSION_TOKEN``,
    deliberately is NOT the key to pin. ``.env`` loads with ``override=True``, so
    pinning that name hands the same fixed token to *every* backend on the
    machine — including the one the desktop app spawns, which mints a fresh
    token per launch and then cannot authenticate against its own gateway. Under
    a dedicated name the office backend still receives it (passed inline on the
    command line) while every other backend keeps minting its own.
    """
    import os

    token = (os.environ.get("HERMES3D_OFFICE_TOKEN") or "").strip()
    if token:
        return token
    return _default_home_token("HERMES3D_OFFICE_TOKEN")


def _resolve_profile() -> str:
    """Which profile produced this turn.

    One ``hermes serve`` backend runs every profile, so the answer is per-turn
    rather than per-process; ``get_active_profile_name()`` reflects the profile
    scope in force while the hook runs.
    """
    try:
        from hermes_cli.profiles import get_active_profile_name

        return str(get_active_profile_name() or "")
    except Exception as exc:
        _log.debug("hermes3d-office-bridge: profile lookup failed: %s", exc)
        return ""


def _publish_activity(profile: str, session_id: str, run_id: str, phase: str) -> None:
    if _publisher is None:
        return
    _publisher.publish({
        "v": FRAME_VERSION,
        "kind": "agent.activity",
        "profile": profile,
        "sessionId": session_id,
        "runId": run_id,
        "phase": phase,
        "atMs": int(time.time() * 1000),
    })


def _repeat_activity() -> None:
    while not _activity_stop.wait(20):
        try:
            with _activity_lock:
                now = time.monotonic()
                for key, (run_id, started) in list(_active_turns.items()):
                    if now - started > _ACTIVITY_TTL_S:
                        del _active_turns[key]
                        _publish_activity(*key, run_id, "end")
                    else:
                        _publish_activity(*key, run_id, "start")
        except Exception as exc:
            _log.debug("hermes3d-office-bridge: activity heartbeat skipped: %s", exc)


def _handle_pre_llm_call(**kwargs: Any) -> None:
    try:
        key = (_resolve_profile(), str(kwargs.get("session_id") or ""))
        if not all(key):
            return
        with _activity_lock:
            if key in _active_turns or len(_active_turns) >= _MAX_ACTIVE_TURNS:
                return
            run_id = str(kwargs.get("run_id") or uuid4().hex)
            _active_turns[key] = (run_id, time.monotonic())
            _publish_activity(*key, run_id, "start")
    except Exception as exc:
        _log.debug("hermes3d-office-bridge: activity start skipped: %s", exc)


def _end_activity(profile: str, session_id: str) -> None:
    try:
        with _activity_lock:
            active = _active_turns.pop((profile, session_id), None)
            if active:
                _publish_activity(profile, session_id, active[0], "end")
    except Exception as exc:
        _log.debug("hermes3d-office-bridge: activity end skipped: %s", exc)


def _handle_session_end(**kwargs: Any) -> None:
    _end_activity(_resolve_profile(), str(kwargs.get("session_id") or ""))


def _handle_post_llm_call(**kwargs: Any) -> None:
    if _publisher is None:
        return
    profile = _resolve_profile()
    session_id = str(kwargs.get("session_id") or "")
    try:
        text = str(kwargs.get("assistant_response") or "").strip()
        if text:
            _publisher.publish(build_turn_frame(
                profile=profile, text=text, session_id=session_id,
                platform=str(kwargs.get("platform") or ""),
            ))
    except Exception as exc:
        _log.debug("hermes3d-office-bridge: publish skipped: %s", exc)
    finally:
        _end_activity(profile, session_id)


def register(ctx: Any) -> None:
    global _publisher

    token = _resolve_token()
    if not token:
        _log.warning(
            "hermes3d-office-bridge: HERMES3D_OFFICE_TOKEN is unset; turns will "
            "not be published. Pin it in ~/.hermes/.env."
        )
        return

    def setting(key: str, fallback: Any) -> Any:
        try:
            value = ctx.get_config(key, fallback)
        except Exception:
            return fallback
        return fallback if value in (None, "") else value

    try:
        url = build_publish_url(
            host=str(setting("host", DEFAULT_HOST)),
            port=int(setting("port", DEFAULT_PORT)),
            channel=str(setting("channel", DEFAULT_CHANNEL)),
            secure=setting("secure", False) is True,
        )
    except (TypeError, ValueError):
        _log.warning("hermes3d-office-bridge: invalid publisher address")
        return
    _publisher = OfficePublisher(url, token)
    # A one-shot CLI turn ends its process the moment the hook returns, well
    # before a background send completes. Give the queue a bounded chance to
    # drain so those turns reach the office too, not just long-lived backends.
    atexit.register(_publisher.flush)
    atexit.register(_activity_stop.set)
    threading.Thread(target=_repeat_activity, daemon=True, name="hermes3d-activity").start()
    ctx.register_hook("pre_llm_call", _handle_pre_llm_call)
    ctx.register_hook("post_llm_call", _handle_post_llm_call)
    ctx.register_hook("on_session_end", _handle_session_end)
