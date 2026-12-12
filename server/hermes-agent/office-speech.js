/**
 * Subscriber for agent turns published by the office bridge plugin.
 *
 * A hermes-agent backend delivers message events only to the client that
 * submitted the prompt, so an office watching from the outside never sees the
 * chatter when you talk to your agents somewhere else — the desktop app, the
 * TUI, the CLI. The companion plugin in `plugins/hermes3d-office-bridge`
 * republishes each finished turn on the backend's event bus; this reads that
 * bus and hands the turns to the bridge.
 *
 * The subscription is entirely optional. A backend without the plugin simply
 * never publishes, so the office behaves exactly as it did before. Connection
 * failures retry quietly rather than disturbing the gateway session.
 */

const { WebSocket } = require("ws");
const { HermesHttpError } = require("./http");
const { mintSocketProtocols, parseNativeWsUrl } = require("./socket-auth");

/** Where the dashboard fans published frames out to subscribers. */
const HERMES_AGENT_EVENTS_PATH = "/api/events";

/** Must match the plugin's default and the backend's channel-name rules. */
const DEFAULT_CHANNEL = "hermes3d";

const RECONNECT_BACKOFF_MS = [1_000, 2_000, 5_000, 15_000, 30_000];

/** Frame shape the plugin emits; anything else on the channel is ignored. */
const FRAME_KIND = "agent.turn";

/**
 * A turn older than this is dropped. Reconnecting can deliver a backlog, and
 * replaying stale speech would huddle idle characters for no reason.
 */
const MAX_TURN_AGE_MS = 20_000;

const buildEventsUrl = (baseUrl, channel) => {
  const parsed = parseNativeWsUrl(baseUrl);
  parsed.pathname = HERMES_AGENT_EVENTS_PATH;
  parsed.searchParams.set("channel", channel || DEFAULT_CHANNEL);
  return parsed.toString();
};

/**
 * Validate one published frame.
 *
 * Returns null for anything that is not a well-formed, recent turn: the
 * channel is shared, so unrelated or malformed traffic must not reach the
 * office.
 */
const parseTurnFrame = (raw, nowMs = Date.now()) => {
  let frame;
  try {
    frame = JSON.parse(typeof raw === "string" ? raw : String(raw));
  } catch {
    return null;
  }
  if (!frame || typeof frame !== "object") return null;
  if (frame.kind === "agent.activity") {
    const profile = typeof frame.profile === "string" ? frame.profile.trim() : "";
    const sessionId = typeof frame.sessionId === "string" ? frame.sessionId.trim() : "";
    const runId = typeof frame.runId === "string" ? frame.runId.trim() : "";
    if (!profile || profile.length > 64 || !sessionId || sessionId.length > 256 || runId.length > 256 ||
        !["start", "end", "error"].includes(frame.phase) || !Number.isFinite(frame.atMs) ||
        Math.abs(nowMs - frame.atMs) > MAX_TURN_AGE_MS) return null;
    return { kind: frame.kind, profile, sessionId, runId, phase: frame.phase, atMs: frame.atMs };
  }
  if (frame.kind !== FRAME_KIND) return null;

  const profile = typeof frame.profile === "string" ? frame.profile.trim() : "";
  const text = typeof frame.text === "string" ? frame.text.trim() : "";
  if (!profile || !text) return null;

  const atMs = Number.isFinite(frame.atMs) ? Number(frame.atMs) : nowMs;
  if (nowMs - atMs > MAX_TURN_AGE_MS) return null;

  return {
    profile,
    text,
    sessionId: typeof frame.sessionId === "string" ? frame.sessionId : "",
    atMs,
  };
};

/**
 * Subscribe to published turns.
 *
 * `onTurn` is called with `{ profile, text, sessionId, atMs }`. Returns a
 * handle with `close()`.
 */
function createOfficeSpeechSubscriber(options) {
  const {
    url,
    token,
    channel = DEFAULT_CHANNEL,
    onTurn,
    log = () => {},
  } = options || {};

  let eventsUrl;
  try {
    eventsUrl = buildEventsUrl(url, channel);
  } catch (err) {
    log(`[office-speech] disabled: ${err.message}`);
    return { close() {} };
  }

  let socket = null;
  let closed = false;
  let failures = 0;
  let timer = null;
  let connectAbort = null;

  const scheduleReconnect = () => {
    if (closed || timer) return;
    const gap = RECONNECT_BACKOFF_MS[Math.min(failures, RECONNECT_BACKOFF_MS.length - 1)];
    failures += 1;
    timer = setTimeout(() => {
      timer = null;
      void open();
    }, gap);
    if (typeof timer.unref === "function") timer.unref();
  };

  async function open() {
    if (closed) return;
    connectAbort = new AbortController();
    let protocols;
    try {
      protocols = await mintSocketProtocols({ wsUrl: url, token, signal: connectAbort.signal, channel: true });
    } catch (error) {
      if (closed) return;
      if (error instanceof HermesHttpError && [401, 403, 404, 405].includes(error.status)) {
        log(`[office-speech] event channel tickets unavailable (HTTP ${error.status}); server requires a gated event bus.`);
        return;
      }
      scheduleReconnect();
      return;
    } finally {
      connectAbort = null;
    }
    if (closed) return;

    // Hermes accepts the ticket offer but selects no subprotocol on the event bus.
    const ws = new WebSocket(eventsUrl, {
      headers: { "Sec-WebSocket-Protocol": protocols.join(", ") },
      handshakeTimeout: 10_000,
      maxPayload: 64 * 1024,
    });
    socket = ws;

    ws.on("open", () => {
      failures = 0;
      log("[office-speech] subscribed to the Hermes event bus");
    });

    ws.on("message", (raw) => {
      const asText = Buffer.isBuffer(raw) ? raw.toString() : raw;
      const turn = parseTurnFrame(asText);
      if (!turn) {
        log("[office-speech] frame rejected by parser");
        return;
      }
      try {
        onTurn?.(turn);
      } catch (err) {
        log(`[office-speech] handler failed: ${err.message}`);
      }
    });

    ws.on("close", scheduleReconnect);

    ws.on("unexpected-response", (request, response) => {
      response.resume();
      request.destroy();
      scheduleReconnect();
    });

    ws.on("error", () => {
      // `close` always follows, which is where reconnects are scheduled.
    });
  }

  void open();

  return {
    close() {
      closed = true;
      connectAbort?.abort();
      if (timer) clearTimeout(timer);
      timer = null;
      try {
        socket?.close();
      } catch {
        // Already gone.
      }
    },
  };
}

module.exports = {
  DEFAULT_CHANNEL,
  HERMES_AGENT_EVENTS_PATH,
  MAX_TURN_AGE_MS,
  buildEventsUrl,
  createOfficeSpeechSubscriber,
  parseTurnFrame,
};
