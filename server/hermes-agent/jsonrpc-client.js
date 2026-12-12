/**
 * JSON-RPC 2.0 WebSocket client for a hermes-agent backend.
 *
 * hermes-agent exposes its gateway at `/api/ws` and speaks JSON-RPC 2.0, one
 * JSON object per WebSocket frame. Requests carry an `id`; events arrive as
 * notifications with `method: "event"` and no `id`. The server emits a
 * `gateway.ready` event immediately after the socket opens.
 *
 * The deployment credential authenticates an HTTP ticket request on the same
 * origin. The one-use ticket travels in the WebSocket subprotocol offer.
 */

const { EventEmitter } = require("node:events");
const { WebSocket } = require("ws");
const { HermesHttpError } = require("./http");
const { GATEWAY_TICKET_PREFIX, mintSocketProtocols, parseNativeWsUrl } = require("./socket-auth");

/** hermes-agent serves its JSON-RPC gateway at this path. */
const HERMES_AGENT_WS_PATH = "/api/ws";

const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;

/** Close code hermes-agent uses when the credential is missing or wrong. */
const CLOSE_AUTH_FAILED = 4401;

/** Close code hermes-agent uses for host, origin, or peer rejection. */
const CLOSE_FORBIDDEN = 4403;

const buildJsonRpcUrl = (baseUrl) => {
  const parsed = parseNativeWsUrl(baseUrl);
  parsed.pathname = parsed.pathname.replace(/\/+$/, "") || HERMES_AGENT_WS_PATH;
  return parsed.toString();
};

/** Keep credentials, query and fragments out of diagnostics. */
const redactUrl = (value) => {
  try {
    const parsed = new URL(value);
    if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) return "(invalid URL)";
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "(invalid URL)";
  }
};

const describeCloseCode = (code, reason) => {
  if (code === CLOSE_AUTH_FAILED) return "Hermes Agent rejected the WebSocket ticket (4401).";
  if (code === CLOSE_FORBIDDEN) return "Hermes Agent refused the upgrade (4403). Verify its listener, Host and Origin policy.";
  return `Hermes Agent closed the connection (${code})${reason ? `: ${reason}` : ""}.`;
};

const describeConnectError = (error) => {
  if (!(error instanceof HermesHttpError)) return error.message;
  return `Hermes Agent ticket request returned HTTP ${error.status}. Verify the deployment session token and use a ticket-capable gateway listener.`;
};

/**
 * Emits:
 *   "ready"  (payload)          — gateway.ready received
 *   "event"  (type, sessionId, payload)
 *   "close"  (code, reason)
 *   "error"  (Error)
 */
class HermesAgentJsonRpcClient extends EventEmitter {
  constructor({
    url,
    token,
    requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    handshakeTimeoutMs = undefined,
    log = () => {},
  }) {
    super();
    this.log = log;
    this.url = buildJsonRpcUrl(url);
    this.token = typeof token === "string" ? token.trim() : "";
    this.requestTimeoutMs = requestTimeoutMs;
    this.handshakeTimeoutMs = handshakeTimeoutMs;
    this.connectAbort = null;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.ready = false;
    this.closed = false;
  }

  connect() {
    if (this.closed || this.ws || this.connectAbort) return;
    const abort = new AbortController();
    this.connectAbort = abort;
    void this._connect(abort);
  }

  async _connect(abort) {
    try {
      const protocols = await mintSocketProtocols({
        wsUrl: this.url, token: this.token, signal: abort.signal, timeoutMs: this.handshakeTimeoutMs,
      });
      if (!this.closed) this._openSocket(protocols);
    } catch (error) {
      if (this.closed) return;
      this.closed = true;
      this.emit("error", new Error(describeConnectError(error)));
    } finally {
      this.connectAbort = null;
    }
  }

  _openSocket(protocols) {
    this.log(`[hermes-agent] opening ${redactUrl(this.url)}`);
    const ws = new WebSocket(this.url, protocols, { handshakeTimeout: this.handshakeTimeoutMs });
    this.ws = ws;

    ws.on("open", () => this.log("[hermes-agent] upgrade accepted; waiting for gateway.ready"));
    ws.on("message", (raw) => this._onMessage(raw));
    ws.on("close", (code, reasonBuffer) => {
      let reason = String(reasonBuffer ?? "");
      for (const credential of [this.token, protocols[1], protocols[1].slice(GATEWAY_TICKET_PREFIX.length)]) {
        if (credential) reason = reason.replaceAll(credential, "[redacted]");
      }
      this.log(`[hermes-agent] closed (${code})`);
      this._failAllPending(new Error(describeCloseCode(code, reason)));
      this.ready = false;
      this.closed = true;
      this.emit("close", code, reason);
    });
    ws.on("error", () => {
      if (this.closed) return;
      const error = new Error("Hermes Agent WebSocket connection failed.");
      this._failAllPending(error);
      this.emit("error", error);
    });
    ws.on("unexpected-response", (request, response) => {
      const status = response.statusCode;
      this.log(`[hermes-agent] upgrade rejected with HTTP ${status}`);
      response.resume();
      this.closed = true;
      request.destroy();
      this.emit("error", new Error(`Hermes Agent rejected the ticketed WebSocket upgrade (HTTP ${status}).`));
    });
  }

  _onMessage(raw) {
    let frame;
    try {
      frame = JSON.parse(String(raw ?? ""));
    } catch {
      return;
    }
    if (!frame || typeof frame !== "object") return;

    if (frame.id !== undefined && frame.id !== null) {
      if (typeof frame.method === "string") {
        this.emit("server_request", frame.method, frame.id, frame.params);
        return;
      }
      const entry = this.pending.get(frame.id);
      if (!entry) return;
      this.pending.delete(frame.id);
      clearTimeout(entry.timer);
      if (frame.error) {
        const err = new Error(frame.error.message || "hermes-agent returned an error");
        err.code = frame.error.code;
        err.data = frame.error.data;
        entry.reject(err);
      } else {
        entry.resolve(frame.result ?? {});
      }
      return;
    }

    if (frame.method === "event" && frame.params && typeof frame.params === "object") {
      const { type, session_id: sessionId, payload } = frame.params;
      if (type === "gateway.ready") {
        this.ready = true;
        this.emit("ready", payload ?? {});
        return;
      }
      this.emit("event", type, sessionId ?? "", payload ?? {}, frame.params);
    }
  }

  request(method, params = {}, timeoutMs = this.requestTimeoutMs) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("hermes-agent connection is not open."));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`hermes-agent did not answer "${method}" within ${timeoutMs}ms.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }), (error) => {
          if (!error) return;
          clearTimeout(timer);
          this.pending.delete(id);
          reject(error);
        });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  respondUnsupported(id) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "Unsupported server request" } }), () => {});
  }

  _failAllPending(err) {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(err);
    }
    this.pending.clear();
  }

  close(code = 1000, reason = "") {
    this.closed = true;
    this.connectAbort?.abort();
    try {
      this.ws?.close(code, reason);
    } catch {}
  }

  terminate() {
    this.closed = true;
    this.connectAbort?.abort();
    try {
      this.ws?.terminate();
    } catch {}
  }
}

module.exports = {
  HermesAgentJsonRpcClient,
  buildJsonRpcUrl,
  redactUrl,
  describeCloseCode,
  HERMES_AGENT_WS_PATH,
};
