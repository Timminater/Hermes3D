const { HermesHttpError, requestHermesJson } = require("./http");

const GATEWAY_PROTOCOL = "hermes-gateway-v1";
const GATEWAY_TICKET_PREFIX = "hermes-gateway-ticket.";
const WEBAPP_TICKET_PATH = "/api/webapp/socket-ticket?socket=gateway";
const GATED_TICKET_PATH = "/api/auth/ws-ticket";
const DEFAULT_TIMEOUT_MS = 5_000;

const parseNativeWsUrl = (value) => {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) throw new Error("Hermes Agent URL is empty.");
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("Hermes Agent URL is invalid.");
  }
  if (parsed.protocol === "https:") parsed.protocol = "wss:";
  else if (parsed.protocol === "http:") parsed.protocol = "ws:";
  else if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error("Unsupported scheme for a Hermes Agent URL.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Use a Hermes Agent URL without user info, query or fragment. Configure the token separately.");
  }
  return parsed;
};

const requestTicket = async ({ wsUrl, token, signal, path, timeoutMs }) => {
  const response = await requestHermesJson({
    wsUrl, token, signal, path, timeoutMs, method: "POST", includeErrorDetail: false,
  });
  const ticket = response?.ticket;
  if (typeof ticket !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(ticket)) {
    throw new Error("Hermes Agent returned an invalid WebSocket ticket.");
  }
  return ticket;
};

/** Mint a new ticket for every upgrade. Gated event channels require an unnamed ticket. */
const mintSocketProtocols = async ({ wsUrl, token, signal, channel = false, timeoutMs = DEFAULT_TIMEOUT_MS }) => {
  if (typeof token !== "string" || !token.trim()) throw new Error("Configure the Hermes Agent deployment session token.");
  const request = { wsUrl, token, signal, timeoutMs };
  let ticket;
  if (channel) {
    ticket = await requestTicket({ ...request, path: GATED_TICKET_PATH });
  } else {
    try {
      ticket = await requestTicket({ ...request, path: WEBAPP_TICKET_PATH });
    } catch (error) {
      if (!(error instanceof HermesHttpError) || ![404, 405].includes(error.status)) throw error;
      ticket = await requestTicket({ ...request, path: GATED_TICKET_PATH });
    }
  }
  return [GATEWAY_PROTOCOL, `${GATEWAY_TICKET_PREFIX}${ticket}`];
};

module.exports = { GATEWAY_TICKET_PREFIX, mintSocketProtocols, parseNativeWsUrl };
