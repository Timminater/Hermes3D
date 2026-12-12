// @vitest-environment node
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { expect, it } from "vitest";
import { createHermesAgentUpstream } from "../../server/hermes-agent/bridge";

it("does not wait for unavailable native REST capabilities to admit a healthy WebSocket", async () => {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(request.url ?? "");
    if (request.url === "/api/webapp/socket-ticket?socket=gateway") {
      response.writeHead(200).end(JSON.stringify({ ticket: "fixture-one-use-gateway-ticket-id" }));
    }
  });
  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws, request) => {
    if (!request.url?.startsWith("/api/ws")) return;
    ws.send(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type: "gateway.ready", payload: {} } }));
    ws.on("message", (data) => {
      const frame = JSON.parse(String(data));
      const result = frame.method === "profiles.list" ? { profiles: [{ name: "default", is_default: true }] } : {};
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: frame.id, result }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const upstream = createHermesAgentUpstream({ url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
    token: "fixture-deployment-token", capabilityProbeTimeoutMs: 100 });
  upstream.on("error", () => {});
  try {
    await once(upstream, "open");
    const response = once(upstream, "message");
    upstream.send(JSON.stringify({ type: "req", id: "hello", method: "connect" }));
    const [frame] = await response;
    const hello = JSON.parse(frame);
    expect(hello).toMatchObject({ ok: true, payload: { type: "hello-ok", adapterType: "hermes-agent" } });
    expect(hello.payload.features.methods).toContain("sessions.list");
    expect(hello.payload.features.methods).not.toContain("tasks.create");
    expect(hello.payload.features.methods).not.toContain("tasks.detail");
    expect(hello.payload.features.methods).not.toContain("cron.add");
    expect(requests.some((path) => path.startsWith("/api/cron/jobs"))).toBe(true);
  } finally {
    upstream.terminate();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 3_000);
