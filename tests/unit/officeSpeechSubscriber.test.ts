// @vitest-environment node
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";

const { MAX_TURN_AGE_MS, buildEventsUrl, createOfficeSpeechSubscriber, parseTurnFrame } = await import(
  "../../server/hermes-agent/office-speech"
);

const NOW = 1_700_000_000_000;

const frame = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1,
    kind: "agent.turn",
    profile: "pr-fixer",
    text: "Good morning!",
    sessionId: "20260820_104030_9942e6",
    atMs: NOW,
    ...overrides,
  });

describe("buildEventsUrl", () => {
  it("points a bare origin at the subscriber endpoint", () => {
    const url = new URL(buildEventsUrl("ws://localhost:9119", "hermes3d"));
    expect(url.pathname).toBe("/api/events");
    expect(url.searchParams.get("channel")).toBe("hermes3d");
    expect(url.search).toBe("?channel=hermes3d");
  });

  it("upgrades http and https to their WebSocket schemes", () => {
    expect(buildEventsUrl("http://localhost:9119", "c")).toMatch(/^ws:/);
    expect(buildEventsUrl("https://box.ts.net:10000", "c")).toMatch(/^wss:/);
  });

  it("replaces a gateway path rather than appending to it", () => {
    const url = new URL(buildEventsUrl("ws://localhost:9119/api/ws", "c"));
    expect(url.pathname).toBe("/api/events");
  });

  it("rejects a URL with a legacy token", () => {
    expect(() => buildEventsUrl("ws://localhost:9119?token=secret", "c")).toThrow();
  });

  it.each([
    ["an empty url", ""],
    ["an unsupported scheme", "ftp://localhost:9119"],
  ])("rejects %s", (_label, input) => {
    expect(() => buildEventsUrl(input, "c")).toThrow();
  });
});

describe("parseTurnFrame", () => {
  it("accepts a well-formed turn", () => {
    expect(parseTurnFrame(frame(), NOW)).toEqual({
      profile: "pr-fixer",
      text: "Good morning!",
      sessionId: "20260820_104030_9942e6",
      atMs: NOW,
    });
  });

  it.each([
    ["malformed json", "{not json"],
    ["another publisher's frame", JSON.stringify({ kind: "something.else" })],
    ["a turn with no profile", frame({ profile: "" })],
    ["a turn with no text", frame({ text: "  " })],
  ])("ignores %s", (_label, input) => {
    expect(parseTurnFrame(input, NOW)).toBeNull();
  });

  it("drops a stale turn from a reconnect backlog", () => {
    expect(parseTurnFrame(frame({ atMs: NOW - MAX_TURN_AGE_MS - 1 }), NOW)).toBeNull();
  });

  it("treats a turn with no timestamp as current", () => {
    expect(parseTurnFrame(frame({ atMs: undefined }), NOW)?.atMs).toBe(NOW);
  });
});

it("mints a separate gated ticket and receives an event without a selected subprotocol", async () => {
  const token = "office-deployment-credential";
  const ticket = randomBytes(32).toString("base64url");
  const mintRequests: { method?: string; url?: string; token?: string | string[] }[] = [];
  const upgrades: { path?: string; protocol?: string; token?: string | string[] }[] = [];
  const server = createServer((request, response) => {
    mintRequests.push({ method: request.method, url: request.url, token: request.headers["x-hermes-session-token"] });
    response.writeHead(200).end(JSON.stringify({ ticket }));
  });
  const wss = new WebSocketServer({ noServer: true, handleProtocols: () => false });
  server.on("upgrade", (request, socket, head) => {
    upgrades.push({
      path: request.url,
      protocol: request.headers["sec-websocket-protocol"],
      token: request.headers["x-hermes-session-token"],
    });
    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.send(frame({ atMs: Date.now() }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let subscriber: { close: () => void } | undefined;
  try {
    const observed = await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("No office activity received")), 2_000);
      subscriber = createOfficeSpeechSubscriber({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        token,
        onTurn: (value: unknown) => {
          clearTimeout(timer);
          resolve(value);
        },
      });
    });
    expect(observed).toMatchObject({ profile: "pr-fixer", text: "Good morning!" });
    expect(mintRequests).toEqual([{ method: "POST", url: "/api/auth/ws-ticket", token }]);
    expect(upgrades).toEqual([{
      path: "/api/events?channel=hermes3d",
      protocol: `hermes-gateway-v1, hermes-gateway-ticket.${ticket}`,
      token: undefined,
    }]);
  } finally {
    subscriber?.close();
    for (const ws of wss.clients) ws.terminate();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
