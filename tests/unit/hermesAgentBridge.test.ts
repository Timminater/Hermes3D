// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { WebSocketServer, type WebSocket as WsSocket } from "ws";
import type { AddressInfo } from "node:net";

const { HermesAgentJsonRpcClient, buildJsonRpcUrl, redactUrl } = await import("../../server/hermes-agent/jsonrpc-client");
const { createHermesAgentUpstream, toHermes3dMessages } = await import(
  "../../server/hermes-agent/bridge"
);

type Frame = Record<string, unknown>;
type RpcHandler = (params: Frame, emit: (type: string, payload: Frame, sessionId?: string, metadata?: Frame) => void) => Frame | void | Promise<Frame | void>;

/** Read a dotted path out of a decoded frame without widening everything to `any`. */
const at = (source: unknown, path: string): unknown =>
  path
    .split(".")
    .reduce<unknown>((acc, key) => (acc as Record<string, unknown> | undefined)?.[key], source);

const servers: WebSocketServer[] = [];
const httpServers: Server[] = [];
const DEPLOYMENT_TOKEN = "fixture-deployment-token";
const WEBAPP_TICKET_PATH = "/api/webapp/socket-ticket?socket=gateway";
const GATED_TICKET_PATH = "/api/auth/ws-ticket";
const TICKET_PREFIX = "hermes-gateway-ticket.";
const upstreams: { terminate: () => void }[] = [];

afterEach(async () => {
  for (const upstream of upstreams.splice(0)) {
    try {
      upstream.terminate();
    } catch {}
  }
  for (const server of servers.splice(0)) {
    for (const client of server.clients) client.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const server of httpServers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/**
 * Minimal stand-in for hermes-agent's /api/ws: emits gateway.ready on connect,
 * answers JSON-RPC requests from `handlers`, and lets a handler push events.
 */
const startFakeHermesAgent = async (
  handlers: Record<string, RpcHandler>, canonical = false,
  { namedStatus = 200, gatedStatus = 200, refuseUpgrade = false } = {},
) => {
  const tickets = new Set<string>();
  const mints: { method: string | undefined; path: string; token: string | string[] | undefined }[] = [];
  const upgrades: { path: string | undefined; host: string | undefined; token: string | string[] | undefined }[] = [];
  const http = createServer((request, response) => {
    const path = request.url ?? "";
    if (path !== WEBAPP_TICKET_PATH && path !== GATED_TICKET_PATH) {
      response.writeHead(404).end();
      return;
    }
    const token = request.headers["x-hermes-session-token"];
    mints.push({ method: request.method, path, token });
    const status = request.method === "POST" && token === DEPLOYMENT_TOKEN
      ? path === WEBAPP_TICKET_PATH ? namedStatus : gatedStatus
      : 401;
    if (status !== 200) {
      response.writeHead(status).end();
      return;
    }
    const ticket = randomBytes(32).toString("base64url");
    tickets.add(ticket);
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ticket }));
  });
  httpServers.push(http);
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const wss = new WebSocketServer({ noServer: true });
  servers.push(wss);
  http.on("upgrade", (request, socket, head) => {
    const protocols = request.headers["sec-websocket-protocol"]?.split(/,\s*/) ?? [];
    const ticket = protocols.find((protocol) => protocol.startsWith(TICKET_PREFIX))?.slice(TICKET_PREFIX.length);
    upgrades.push({ path: request.url, host: request.headers.host, token: request.headers["x-hermes-session-token"] });
    if (refuseUpgrade || request.url !== "/api/ws" || !protocols.includes("hermes-gateway-v1") || !ticket || !tickets.delete(ticket)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, request));
  });

  const received: Frame[] = [];
  const connections = new Set<WsSocket>();

  wss.on("connection", (ws: WsSocket, req) => {
    connections.add(ws);
    ws.on("close", () => connections.delete(ws));
    const url = new URL(req.url ?? "/", "http://localhost");
    received.push({ __connect: true, path: url.pathname, query: url.search, protocol: ws.protocol });

    const send = (obj: unknown) => ws.send(JSON.stringify(obj));
    const emit = (type: string, payload: Frame, sessionId = "s1", metadata?: Frame) =>
      send({ jsonrpc: "2.0", method: "event", params: { type, session_id: sessionId, payload, ...metadata } });

    send({ jsonrpc: "2.0", method: "event", params: { type: "gateway.ready", payload: canonical ? { session_authority: true } : {} } });

    ws.on("message", async (raw) => {
      const request = JSON.parse(String(raw)) as Frame;
      received.push(request);
      const handler = handlers[String(request.method)] ?? (
        request.method === "session.list" ? () => ({ sessions: [] }) :
          canonical && request.method === "runtime.describe" ? () => ({ capabilities: ["session-transcript-v1"] }) :
            undefined
      );
      if (!handler && canonical && request.method === "session.resume" && at(request, "params.title")) {
        send({ jsonrpc: "2.0", id: request.id, error: { code: 4001, message: "not_found", data: { reason: "not_found" } } });
        return;
      }
      if (!handler) {
        send({
          jsonrpc: "2.0",
          id: request.id,
          error: { code: -32601, message: "unknown method" },
        });
        return;
      }
      try {
        const result = await handler((request.params ?? {}) as Frame, emit);
        send({ jsonrpc: "2.0", id: request.id, result: result ?? {} });
      } catch (error) {
        const failure = error as Error & { data?: Record<string, unknown> };
        send({ jsonrpc: "2.0", id: request.id, error: { code: 4001, message: failure.message, data: failure.data } });
      }
    });
  });

  const { port } = http.address() as AddressInfo;
  const push = (frame: Frame) => {
    for (const ws of connections) ws.send(JSON.stringify({ jsonrpc: "2.0", ...frame }));
  };
  return { url: `ws://127.0.0.1:${port}`, mints, upgrades, received, push, disconnect: () => {
    for (const ws of connections) ws.terminate();
  } };
};

/** Drive the bridge and collect the frames it sends back toward the browser. */
const openBridge = async (url: string, token = DEPLOYMENT_TOKEN) => {
  const frames: Frame[] = [];
  const upstream = createHermesAgentUpstream({ url, token });
  upstreams.push(upstream);
  upstream.on("message", (raw: string) => frames.push(JSON.parse(raw) as Frame));

  await new Promise<void>((resolve, reject) => {
    upstream.on("open", () => resolve());
    upstream.on("error", reject);
    setTimeout(() => reject(new Error("bridge did not open")), 5000);
  });

  const send = (frame: Frame) => upstream.send(JSON.stringify(frame));

  const waitFor = async (predicate: (frame: Frame) => boolean, label: string) => {
    const start = Date.now();
    while (Date.now() - start < 5000) {
      const hit = frames.find(predicate);
      if (hit) return hit;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`timed out waiting for ${label}; saw ${JSON.stringify(frames)}`);
  };

  const call = (id: string, method: string, params: Frame = {}) => {
    send({ type: "req", id, method, params });
    return waitFor((frame) => frame.type === "res" && frame.id === id, method);
  };
  return { upstream, frames, send, waitFor, call };
};

describe("native Hermes socket authentication", () => {
  it("maps HTTP origins to their WebSocket gateway and keeps a supplied path", () => {
    expect(buildJsonRpcUrl("https://host.example:8443")).toBe("wss://host.example:8443/api/ws");
    expect(buildJsonRpcUrl("http://localhost:9119/")).toBe("ws://localhost:9119/api/ws");
    expect(buildJsonRpcUrl("wss://host.example/api/ws")).toBe("wss://host.example/api/ws");
  });

  it.each(["ftp://host", "wss://host/api/ws?token=secret", "wss://secret@host", "wss://host#secret"])(
    "rejects an invalid or credential-bearing URL", (url) => {
      expect(() => buildJsonRpcUrl(url)).toThrow();
    },
  );

  it("redacts URL user information, query and fragment in diagnostics", () => {
    expect(redactUrl("wss://user:secret@host/api/ws?ticket=other-secret#credential")).toBe("wss://host/api/ws");
    expect(redactUrl("invalid(secret)")).toBe("(invalid URL)");
  });

  it("uses the gated mint when the Webapp mint is unavailable", async () => {
    const agent = await startFakeHermesAgent({}, false, { namedStatus: 404 });
    await openBridge(agent.url);
    expect(agent.mints.map((mint) => mint.path)).toEqual([WEBAPP_TICKET_PATH, GATED_TICKET_PATH]);
    expect(agent.upgrades).toHaveLength(1);
  });

  it("does not fall back or send an upgrade after rejected credentials", async () => {
    const agent = await startFakeHermesAgent({});
    const client = new HermesAgentJsonRpcClient({ url: agent.url, token: "wrong-credential" });
    const error = once(client, "error");
    client.connect();
    expect(await error).toEqual([expect.objectContaining({ message: expect.stringContaining("HTTP 401") })]);
    expect(agent.mints.map((mint) => mint.path)).toEqual([WEBAPP_TICKET_PATH]);
    expect(agent.upgrades).toEqual([]);
  });

  it("refuses an upgrade without changing the configured Host or retrying", async () => {
    const agent = await startFakeHermesAgent({}, false, { refuseUpgrade: true });
    const client = new HermesAgentJsonRpcClient({ url: agent.url, token: DEPLOYMENT_TOKEN });
    const error = once(client, "error");
    client.connect();
    expect(await error).toEqual([expect.objectContaining({ message: expect.stringContaining("HTTP 403") })]);
    expect(agent.mints).toHaveLength(1);
    expect(agent.upgrades).toEqual([{ path: "/api/ws", host: new URL(agent.url).host, token: undefined }]);
    client.terminate();
  });
});

describe("profiles as agents", () => {
  // Verbatim rows from a live hermes-agent `profiles.list`.
  const backendProfiles = [
    {
      name: "default",
      path: "/Users/lukeai1/.hermes",
      is_default: true,
      model: "claude-haiku-4-5-20251001",
      description: "",
      display_name: "",
    },
    {
      name: "allan",
      path: "/Users/lukeai1/.hermes/profiles/allan",
      is_default: false,
      model: "claude-haiku-4-5-20251001",
      description:
        "Allan — technical planner and business systems analyst for Smartways. Converts Jira tickets into plans.",
      display_name: "",
    },
    {
      name: "andrew",
      path: "/Users/lukeai1/.hermes/profiles/andrew",
      is_default: false,
      model: "claude-opus-4-8",
      description: "Andrew — senior full-stack software developer for Smartways.",
      display_name: "",
    },
  ];

  it("gives every profile its own agent", async () => {
    const { toHermes3dAgents } = await import("../../server/hermes-agent/bridge");
    const agents = toHermes3dAgents(backendProfiles);
    expect(agents.map((a) => a.id)).toEqual(["default", "allan", "andrew"]);
    expect(agents.map((a) => a.name)).toEqual(["Default", "Allan", "Andrew"]);
  });

  it("routes each discovered agent by its exact profile", async () => {
    const { toHermes3dAgents } = await import("../../server/hermes-agent/bridge");
    const [def, allan] = toHermes3dAgents(backendProfiles);
    expect(def.profile).toBe("default");
    expect(allan.profile).toBe("allan");
  });

  it("uses the description after the dash as the role", async () => {
    const { toHermes3dAgents } = await import("../../server/hermes-agent/bridge");
    const allan = toHermes3dAgents(backendProfiles)[1];
    expect(allan.role.startsWith("technical planner")).toBe(true);
  });

  it("picks the flagged profile as the default agent", async () => {
    const { toHermes3dAgents, resolveDefaultAgentId } = await import(
      "../../server/hermes-agent/bridge"
    );
    expect(resolveDefaultAgentId(toHermes3dAgents(backendProfiles))).toBe("default");
  });

  it("ignores unusable rows", async () => {
    const { toHermes3dAgents } = await import("../../server/hermes-agent/bridge");
    expect(toHermes3dAgents([null, {}, "x", { name: "" }])).toEqual([]);
    expect(toHermes3dAgents(undefined)).toEqual([]);
  });

  it("advertises every profile and creates sessions against the right one", async () => {
    const createCalls: Frame[] = [];
    const agent = await startFakeHermesAgent({
      "profiles.list": () => ({ profiles: backendProfiles }),
      "session.create": (params) => {
        createCalls.push(params);
        return { session_id: `rt-${createCalls.length}` };
      },
      "prompt.submit": () => ({ status: "streaming" }),
    });
    const bridge = await openBridge(agent.url);

    bridge.send({ type: "req", id: "c1", method: "connect", params: {} });
    await bridge.waitFor((f) => f.type === "res" && f.id === "c1", "hello-ok");

    bridge.send({ type: "req", id: "a1", method: "agents.list", params: {} });
    const listed = await bridge.waitFor((f) => f.type === "res" && f.id === "a1", "agents.list");
    expect((at(listed, "payload.agents") as unknown[]).length).toBe(3);

    // A prompt aimed at Allan's desk must run under Allan's profile.
    bridge.send({
      type: "req",
      id: "s1",
      method: "chat.send",
      params: { sessionKey: "agent:allan:main", message: "hi" },
    });
    await bridge.waitFor((f) => f.type === "res" && f.id === "s1", "chat.send");
    expect(createCalls.at(-1)).toMatchObject({ profile: "allan", source: "desktop", idempotency_key: expect.any(String) });

    // The exact default profile can differ from the backend launch profile.
    bridge.send({
      type: "req",
      id: "s2",
      method: "chat.send",
      params: { sessionKey: "agent:default:main", message: "hi" },
    });
    await bridge.waitFor((f) => f.type === "res" && f.id === "s2", "chat.send default");
    expect(createCalls.at(-1)).toMatchObject({ profile: "default" });
  });

  it("falls back to a single agent when the backend has no profiles.list", async () => {
    const agent = await startFakeHermesAgent({});
    const bridge = await openBridge(agent.url);
    bridge.send({ type: "req", id: "c1", method: "connect", params: {} });
    const res = await bridge.waitFor((f) => f.type === "res" && f.id === "c1", "hello-ok");
    expect((at(res, "payload.snapshot.health.agents") as unknown[]).length).toBe(1);
    expect(at(res, "payload.snapshot.health.defaultAgentId")).toBe("hermes");
  });

  it("reads the current native roster on request without replacing the connection snapshot", async () => {
    let profiles = backendProfiles;
    const agent = await startFakeHermesAgent({ "profiles.list": () => ({ profiles }) });
    const bridge = await openBridge(agent.url);
    expect(await bridge.call("hello", "connect")).toMatchObject({ ok: true });
    profiles = backendProfiles.filter((profile) => profile.name !== "allan");
    const [fresh, cached] = await Promise.all([
      bridge.call("fresh", "agents.list", { refresh: true }),
      bridge.call("cached", "agents.list"),
    ]);
    expect(at(fresh, "payload.agents")).toMatchObject([{ id: "default" }, { id: "andrew" }]);
    expect(at(cached, "payload.agents")).toMatchObject([{ id: "default" }, { id: "allan" }, { id: "andrew" }]);
    expect(at(await bridge.call("still-cached", "agents.list"), "payload.agents")).toEqual(at(cached, "payload.agents"));
  });
});

describe("toHermes3dCronJobs", () => {
  // Verbatim row shape returned by a live hermes-agent `cron.manage` list.
  const agentJob = {
    job_id: "f43da87997a8",
    name: "Daily token spend - morning briefing",
    prompt_preview: "Run `hermes insights --days 1` and extract today's data.",
    schedule: "0 7 * * *",
    repeat: "forever",
    deliver: "origin",
    next_run_at: "2026-08-19T07:00:00-05:00",
    last_run_at: "2026-08-18T07:00:40.472539-05:00",
    last_status: "ok",
    last_delivery_error: null,
    last_fire_error: null,
    enabled: true,
    state: "scheduled",
  };

  it("fills in the fields the office task board reads unguarded", async () => {
    const { toHermes3dCronJobs } = await import("../../server/hermes-agent/bridge");
    const [job] = toHermes3dCronJobs([agentJob]);

    // These four are exactly what crashed the office page when forwarded raw.
    expect(job.id).toBe("f43da87997a8");
    expect(job.payload).toEqual({ kind: "agentTurn", message: agentJob.prompt_preview });
    expect(job.schedule).toEqual({ kind: "cron", expr: "0 7 * * *" });
    expect(typeof job.state).toBe("object");
    expect(job.state.lastStatus).toBe("ok");
    expect(job.state.nextRunAtMs).toBe(Date.parse(agentJob.next_run_at));
    expect(Number.isFinite(job.updatedAtMs)).toBe(true);
  });

  it("marks a running job so the board can show it as working", async () => {
    const { toHermes3dCronJobs } = await import("../../server/hermes-agent/bridge");
    const [job] = toHermes3dCronJobs([{ ...agentJob, state: "running" }]);
    expect(typeof job.state.runningAtMs).toBe("number");
  });

  it("surfaces a failure so the board can flag it", async () => {
    const { toHermes3dCronJobs } = await import("../../server/hermes-agent/bridge");
    const [job] = toHermes3dCronJobs([
      { ...agentJob, last_status: "error", last_fire_error: "boom" },
    ]);
    expect(job.state.lastStatus).toBe("error");
    expect(job.state.lastError).toBe("boom");
  });

  it("drops rows with no id and tolerates junk", async () => {
    const { toHermes3dCronJobs } = await import("../../server/hermes-agent/bridge");
    expect(toHermes3dCronJobs([{}, null, "nope", { name: "no id" }])).toEqual([]);
    expect(toHermes3dCronJobs(undefined)).toEqual([]);
  });

  it("reads the other schedule spellings hermes-agent emits", async () => {
    const { toHermes3dSchedule } = await import("../../server/hermes-agent/bridge");
    expect(toHermes3dSchedule("30m")).toEqual({ kind: "every", everyMs: 1_800_000 });
    expect(toHermes3dSchedule("every 2h")).toEqual({ kind: "every", everyMs: 7_200_000 });
    expect(toHermes3dSchedule("0 9 * * *")).toEqual({ kind: "cron", expr: "0 9 * * *" });
    expect(toHermes3dSchedule("2026-06-01T09:00:00Z")).toEqual({
      kind: "at",
      at: "2026-06-01T09:00:00Z",
    });
  });
});

describe("toHermes3dMessages", () => {
  it("renames text to content and drops non-conversational rows", () => {
    expect(
      toHermes3dMessages([
        { role: "user", text: "hi" },
        { role: "tool", name: "terminal" },
        { role: "assistant", text: "hello" },
      ]),
    ).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
    ]);
  });

  it("returns an empty list for a missing transcript", () => {
    expect(toHermes3dMessages(undefined)).toEqual([]);
  });
});

describe("hermes-agent bridge", () => {
  it("posts the deployment token to mint a fresh ticket for each connection", async () => {
    const agent = await startFakeHermesAgent({});
    await openBridge(agent.url);
    await openBridge(agent.url);

    expect(agent.mints).toEqual([1, 2].map(() => ({
      path: WEBAPP_TICKET_PATH, method: "POST", token: DEPLOYMENT_TOKEN,
    })));
    expect(agent.received.filter((frame) => frame.__connect)).toEqual([1, 2].map(() => ({
      __connect: true, path: "/api/ws", query: "", protocol: "hermes-gateway-v1",
    })));
    expect(agent.upgrades.map((upgrade) => upgrade.token)).toEqual([undefined, undefined]);
  });

  it("answers connect with a hello-ok advertising one agent", async () => {
    const agent = await startFakeHermesAgent({});
    const bridge = await openBridge(agent.url);

    bridge.send({ type: "req", id: "c1", method: "connect", params: {} });
    const res = await bridge.waitFor((f) => f.type === "res" && f.id === "c1", "hello-ok");

    expect(res.ok).toBe(true);
    expect(at(res, "payload.type")).toBe("hello-ok");
    expect(at(res, "payload.snapshot.health.agents")).toHaveLength(1);
    expect(at(res, "payload.snapshot.health.defaultAgentId")).toBe("hermes");
  });

  it("turns chat.send into prompt.submit and streams deltas into chat events", async () => {
    const agent = await startFakeHermesAgent({
      "session.create": () => ({ session_id: "s1", stored_session_id: "stored-1" }),
      "prompt.submit": (_params, emit) => {
        setTimeout(() => {
          emit("message.start", {});
          emit("message.delta", { text: "Hel" });
          emit("message.delta", { text: "lo" });
          emit("message.complete", { text: "Hello", status: "complete" });
        }, 10);
        return { status: "streaming" };
      },
    });
    const bridge = await openBridge(agent.url);

    bridge.send({
      type: "req",
      id: "m1",
      method: "chat.send",
      params: { sessionKey: "agent:hermes:main", message: "hi", idempotencyKey: "run-1" },
    });

    const started = await bridge.waitFor((f) => f.type === "res" && f.id === "m1", "chat.send res");
    expect(started.payload).toMatchObject({ status: "started", runId: "run-1" });

    const submitted = agent.received.find((frame) => frame.method === "prompt.submit");
    expect(submitted?.params).toMatchObject({ session_id: "s1", text: "hi" });

    const final = await bridge.waitFor(
      (f) => f.event === "chat" && at(f, "payload.state") === "final",
      "final chat event",
    );
    expect(at(final, "payload.message")).toEqual({ role: "assistant", content: "Hello" });
    expect(at(final, "payload.runId")).toBe("run-1");

    // Deltas accumulate, so the browser always receives the full text so far.
    const deltas = bridge.frames.filter(
      (f) => f.event === "chat" && at(f, "payload.state") === "delta",
    );
    expect(deltas.map((frame) => at(frame, "payload.message.content"))).toEqual(["", "Hel", "Hello"]);
  });

  it("reports a failed prompt as an error response rather than a silent hang", async () => {
    const agent = await startFakeHermesAgent({
      "session.create": () => ({ session_id: "s1" }),
    });
    const bridge = await openBridge(agent.url);

    bridge.send({
      type: "req",
      id: "m2",
      method: "chat.send",
      params: { sessionKey: "agent:hermes:main", message: "hi" },
    });

    const res = await bridge.waitFor((f) => f.type === "res" && f.id === "m2", "chat.send failure");
    expect(res.ok).toBe(false);
    expect(at(res, "error.code")).toBe("hermes_agent.prompt_failed");
  });

  it("maps chat.abort onto session.interrupt", async () => {
    const agent = await startFakeHermesAgent({
      "session.create": () => ({ session_id: "s1" }),
      "prompt.submit": () => ({ status: "streaming" }),
      "session.interrupt": () => ({ status: "interrupted" }),
    });
    const bridge = await openBridge(agent.url);

    bridge.send({
      type: "req",
      id: "m3",
      method: "chat.send",
      params: { sessionKey: "agent:hermes:main", message: "hi", idempotencyKey: "run-9" },
    });
    await bridge.waitFor((f) => f.type === "res" && f.id === "m3", "chat.send res");

    bridge.send({ type: "req", id: "a1", method: "chat.abort", params: { runId: "run-9" } });
    const res = await bridge.waitFor((f) => f.type === "res" && f.id === "a1", "abort res");

    expect(res.payload).toMatchObject({ ok: true, aborted: 1 });
    expect(agent.received.some((frame) => frame.method === "session.interrupt")).toBe(true);
  });

  it("surfaces stored hermes-agent sessions alongside the main key", async () => {
    const agent = await startFakeHermesAgent({
      "session.list": () => ({
        sessions: [
          { id: "20260409_abc", title: "Yesterday's chat", started_at: 1000 },
          { id: "studio-root", resolved_id: "studio-tip", title: "Hermes3D", source: "desktop" },
        ],
      }),
      "session.resume": (params) => {
        expect(params.session_id).toBe("studio-tip");
        return { session_id: "studio-runtime", stored_session_id: "studio-tip" };
      },
      "session.history": (params) => {
        expect(params.session_id).toBe("studio-runtime");
        return { messages: [{ role: "assistant", content: "Stored Studio history" }] };
      },
    });
    const bridge = await openBridge(agent.url);

    bridge.send({ type: "req", id: "s1", method: "sessions.list", params: {} });
    const res = await bridge.waitFor((f) => f.type === "res" && f.id === "s1", "sessions.list");

    const sessions = at(res, "payload.sessions") as { key: string }[];
    expect(sessions.map((session) => session.key)).toEqual(
      expect.arrayContaining(["agent:hermes:main", "agent:hermes:20260409_abc", "agent:hermes:studio-root"]),
    );
    const history = await bridge.call("history", "chat.history", { sessionKey: "agent:hermes:main" });
    expect(at(history, "payload.messages.0.content")).toBe("Stored Studio history");
    expect(agent.received.some((frame) => at(frame, "params.title") === "Hermes3D")).toBe(true);
  });

  it("reports an unavailable model catalog explicitly", async () => {
    const agent = await startFakeHermesAgent({});
    const bridge = await openBridge(agent.url);

    bridge.send({ type: "req", id: "k1", method: "models.list", params: {} });
    const res = await bridge.waitFor((f) => f.type === "res" && f.id === "k1", "models.list");

    expect(res.ok).toBe(false);
    expect(at(res, "error.message")).toBe("unknown method");
  });
});

const nativeProfiles = [{ name: "default", is_default: true }, { name: "second" }];
const nativeSnapshot = (profile: unknown, model = "old-model") => ({
  session_id: `${profile}-runtime`, stored_session_id: `${profile}-stored`,
  subscription_id: `${profile}-subscription`, execution_generation: 4, revision: 3,
  replay_epoch: "native-epoch", last_sequence: 0,
  info: { model, provider: "custom:loopback" },
  messages: [{ role: "assistant", content: `History for ${profile}`, timestamp: 1_767_000_000 }],
});

const nativeEvent = (sessionId: string, type: string, payload: Frame, metadata: Frame = {}) => ({
  method: "event",
  params: { session_id: sessionId, type, payload, ...metadata },
});

describe("Hermes canonical sessions", () => {
  it("resumes stored sessions with exact profile ownership and streams only their live replay", async () => {
    const agent = await startFakeHermesAgent({
      "profiles.list": () => ({ profiles: nativeProfiles }),
      "session.list": (params) => ({ sessions: [{ id: `${params.profile}-stored`, title: "Hermes3D" }] }),
      "session.resume": (params) => {
        if (params.title !== "Hermes3D" && params.session_id !== `${params.profile}-stored`) throw new Error("profile mismatch");
        return nativeSnapshot(params.profile);
      },
    }, true);
    const bridge = await openBridge(agent.url);
    await bridge.call("hello", "connect");
    const first = await bridge.call("first", "chat.history", { sessionKey: "agent:default:main" });
    const second = await bridge.call("second", "chat.history", { sessionKey: "agent:second:main" });
    expect(at(first, "payload.messages.0.content")).toBe("History for default");
    expect(at(second, "payload.messages.0.content")).toBe("History for second");
    const wrong = await bridge.call("wrong", "chat.history", { sessionKey: "agent:default:second-stored" });
    expect(wrong.ok).toBe(false);
    const metadata = { profile: "second", replay_epoch: "native-epoch", execution_generation: 5, admission_id: "external-1" };
    agent.push(nativeEvent("second-runtime", "message.delta", { text: "Hi", segment: 0, offset: 0 }, { ...metadata, seq: 1 }));
    agent.push(nativeEvent("second-runtime", "message.delta", { text: "Hi", segment: 0, offset: 0 }, { ...metadata, seq: 2 }));
    agent.push(nativeEvent("second-runtime", "message.delta", { text: " there", segment: 0, offset: 2 }, { ...metadata, seq: 3 }));
    agent.push(nativeEvent("second-runtime", "message.complete", { text: "Hi there" }, { ...metadata, seq: 4 }));
    agent.push(nativeEvent("second-runtime", "message.delta", { text: " replay" }, { ...metadata, seq: 5 }));
    await bridge.waitFor((frame) => at(frame, "payload.state") === "final", "same run terminal result");
    await bridge.call("flush", "status");
    const chat = bridge.frames.filter((frame) => frame.event === "chat");
    expect(chat.map((frame) => at(frame, "payload.message.content"))).toEqual(["Hi", "Hi there", "Hi there"]);
    expect(new Set(chat.map((frame) => at(frame, "payload.runId"))).size).toBe(1);
    expect(chat.every((frame) => at(frame, "payload.sessionKey") === "agent:second:main")).toBe(true);
  });

  it("preserves stable submission IDs and refuses a concurrent send to the same session", async () => {
    const agent = await startFakeHermesAgent({
      "session.create": () => nativeSnapshot("hermes"),
      "prompt.submit": () => ({ status: "started", admission_id: "admission-1", execution_generation: 1 }),
    }, true);
    const bridge = await openBridge(agent.url);
    const params = { sessionKey: "agent:hermes:main", idempotencyKey: "browser-run-1", message: "hello" };
    const first = bridge.call("first", "chat.send", params);
    const retry = bridge.call("retry", "chat.send", params);
    const competing = bridge.call("competing", "chat.send", { ...params, idempotencyKey: "other-run" });
    expect((await first).ok).toBe(true);
    expect((await retry).ok).toBe(true);
    expect(at(await competing, "error.code")).toBe("hermes_agent.session_busy");
    expect(agent.received.filter((frame) => frame.method === "prompt.submit").map((frame) => frame.params)).toEqual([
      { session_id: "hermes-stored", text: "hello", submission_id: "browser-run-1" },
    ]);
  });

  it("looks up a profile catalog and changes an exact local model only after fenced readback", async () => {
    let model = "old-model";
    let fail = true;
    const target = "community/project:q4";
    const agent = await startFakeHermesAgent({
      "profiles.list": () => ({ profiles: nativeProfiles }),
      "session.create": (params) => nativeSnapshot(params.profile),
      "session.resume": (params) => nativeSnapshot(params.profile, model),
      "model.options": (params) => ({
        model: "old-model", provider: "custom:loopback",
        providers: [
          { slug: "loopback", aliases: ["custom:loopback"], models: params.profile === "second" ? [target, { id: "local:mixed", name: "Mixed" }] : ["default-only"] },
          { slug: "alternate", aliases: ["custom:alternate"], models: [target] },
        ],
      }),
      "session.mutate": (params) => {
        if (fail) throw new Error("provider offline");
        model = String(at(params, "payload.model"));
        return { session_id: params.session_id, operation: "model", revision: 4 };
      },
    }, true);
    const bridge = await openBridge(agent.url);
    await bridge.call("hello", "connect");
    const catalog = await bridge.call("catalog", "models.list", { agentId: "second" });
    expect(at(catalog, "payload.models")).toEqual(expect.arrayContaining([
      { id: target, provider: "loopback", name: target },
      { id: target, provider: "alternate", name: target },
      { id: "local:mixed", provider: "loopback", name: "Mixed" },
    ]));
    const params = { key: "agent:second:main", model: `loopback/${target}` };
    expect((await bridge.call("failed", "sessions.patch", params)).ok).toBe(false);
    expect(model).toBe("old-model");
    fail = false;
    const changed = await bridge.call("changed", "sessions.patch", params);
    expect(at(changed, "payload.resolved")).toEqual({ model: target, modelProvider: "loopback" });
    expect(agent.received.findLast((frame) => frame.method === "session.mutate")?.params).toMatchObject({
      profile: "second", session_id: "second-stored", expected_revision: 3, expected_generation: 4,
      payload: { model: target, provider: "loopback" },
    });
  });

  it("keeps pending approvals through a failed write and routes each answer to its own profile", async () => {
    let fail = true;
    const agent = await startFakeHermesAgent({
      "profiles.list": () => ({ profiles: nativeProfiles }),
      "session.resume": (params) => nativeSnapshot(params.profile),
      "approval.respond": (params, emit) => {
        if (fail) throw new Error("approval temporarily refused");
        emit("approval.settled", { prompt_id: params.prompt_id }, "second-runtime", { profile: "second" });
        return { status: "resolved", prompt_id: params.prompt_id };
      },
    }, true);
    const bridge = await openBridge(agent.url);
    await bridge.call("hello", "connect");
    await bridge.call("first", "chat.history", { sessionKey: "agent:default:default-stored" });
    await bridge.call("second", "chat.history", { sessionKey: "agent:second:second-stored" });
    for (const profile of ["default", "second"]) {
      agent.push(nativeEvent(`${profile}-runtime`, "approval.request", {
        prompt_id: "shared-prompt", execution_generation: 4, command: "Read fixture",
        choices: ["once", "always", "deny"],
      }, { profile }));
    }
    const second = await bridge.waitFor((frame) => frame.event === "exec.approval.requested" &&
      at(frame, "payload.request.agentId") === "second", "second profile approval");
    const id = at(second, "payload.id");
    expect((await bridge.call("unknown", "exec.approval.resolve", { id, decision: "allow-anything" })).ok).toBe(false);
    expect((await bridge.call("refused", "exec.approval.resolve", { id, decision: "allow-always" })).ok).toBe(false);
    fail = false;
    expect((await bridge.call("confirmed", "exec.approval.resolve", { id, decision: "allow-always" })).ok).toBe(true);
    expect((await bridge.call("retry", "exec.approval.resolve", { id, decision: "allow-always" })).ok).toBe(true);
    expect(bridge.frames.filter((frame) => frame.event === "exec.approval.resolved" && at(frame, "payload.id") === id)
      .map((frame) => at(frame, "payload.decision"))).toEqual(["allow-always"]);
    const answers = agent.received.filter((frame) => frame.method === "approval.respond");
    expect(answers).toHaveLength(2);
    expect(answers[1]?.params).toEqual({
      profile: "second", session_id: "second-stored", choice: "always", prompt_id: "shared-prompt", execution_generation: 4,
    });
    const first = bridge.frames.find((frame) => frame.event === "exec.approval.requested" && at(frame, "payload.request.agentId") === "default");
    const firstId = at(first, "payload.id");
    agent.push(nativeEvent("default-runtime", "approval.settled", { prompt_id: "shared-prompt" }, { profile: "default" }));
    await bridge.waitFor((frame) => frame.event === "exec.approval.resolved" && at(frame, "payload.id") === firstId, "withdrawn approval");
    expect(at(await bridge.call("late", "exec.approval.resolve", { id: firstId, decision: "deny" }), "error.code")).toBe("hermes_agent.approval_not_pending");
  });
});

it.each(["legacy", "canonical"])("keeps unrelated stored conversations out of the %s Studio main session", async (dialect) => {
  const canonical = dialect === "canonical";
  const externalId = "second-external";
  const external = {
    session_id: "external-runtime", stored_session_id: externalId,
    ...(canonical ? { subscription_id: "external-subscription" } : {}),
    messages: [{ role: "assistant", content: "External history" }],
  };
  const agent = await startFakeHermesAgent({
    "profiles.list": () => ({ profiles: nativeProfiles }),
    "session.list": () => ({ sessions: [{ id: externalId, title: "Telegram conversation", source: "telegram" }] }),
    "session.resume": (params) => {
      expect(params.profile).toBe("second");
      if (params.title) throw Object.assign(new Error("No Studio session"), { data: { reason: "not_found" } });
      expect(params.session_id).toBe(externalId);
      return external;
    },
    "session.create": (params) => {
      expect(params).toMatchObject({ title: "Hermes3D", profile: "second" });
      return canonical ? nativeSnapshot("second") : { session_id: "studio-runtime", stored_session_id: "studio-stored" };
    },
    "prompt.submit": (params) => {
      expect(params.session_id).toBe(canonical ? "second-stored" : "studio-runtime");
      return canonical ? { status: "started", admission_id: "studio-run" } : { status: "streaming" };
    },
    "session.history": () => ({ messages: external.messages }),
  }, canonical);
  const bridge = await openBridge(agent.url);
  expect((await bridge.call("hello", "connect")).ok).toBe(true);
  const sessionKey = "agent:second:main";
  const explicitKey = `agent:second:${externalId}`;

  const listed = await bridge.call("list", "sessions.list", { agentId: "second" });
  expect(at(listed, "payload.sessions")).toEqual([expect.objectContaining({ key: explicitKey })]);
  const history = await bridge.call("history", "chat.history", { sessionKey });
  expect(at(history, "payload.messages")).toEqual([]);
  expect(agent.received.some((frame) => frame.method === "session.create" || at(frame, "params.session_id") === externalId)).toBe(false);

  const sent = await bridge.call("send", "chat.send", { sessionKey, message: "Studio message", idempotencyKey: "studio-message" });
  expect(sent.ok).toBe(true);
  const externalHistory = await bridge.call("external", "chat.history", { sessionKey: explicitKey });
  expect(at(externalHistory, "payload.messages.0.content")).toBe("External history");
});

describe("native approval reconnect", () => {
  it("rejects an expired approval and restores only currently pending requests from Hermes", async () => {
    let pending = [{ kind: "approval", prompt_id: "expired", command: "Read fixture", execution_generation: 4, choices: ["once", "deny"], timeout_s: 0.02 }];
    const agent = await startFakeHermesAgent({
      "session.resume": () => ({ ...nativeSnapshot("hermes"), prompts: pending }),
      "approval.respond": (params) => ({ status: "resolved", prompt_id: params.prompt_id }),
    }, true);
    const first = await openBridge(agent.url);
    const sessionKey = "agent:hermes:hermes-stored";
    await first.call("attach-first", "chat.history", { sessionKey });
    const expired = await first.waitFor((frame) => frame.event === "exec.approval.resolved", "approval expiry");
    expect(at(expired, "payload.decision")).toBe("cancelled");
    expect((await first.call("expired", "exec.approval.resolve", { id: at(expired, "payload.id"), decision: "deny" })).ok).toBe(false);
    const closed = new Promise((resolve) => first.upstream.once("close", resolve));
    agent.disconnect();
    await closed;
    pending = [{ ...pending[0]!, prompt_id: "fresh", timeout_s: 60 }];
    const second = await openBridge(agent.url);
    await second.call("stale", "exec.approval.resolve", { id: at(expired, "payload.id"), decision: "deny" });
    await second.call("attach-second", "chat.history", { sessionKey });
    const restored = await second.waitFor((frame) => frame.event === "exec.approval.requested", "snapshot approval");
    expect(at(restored, "payload.id")).toContain("fresh");
    expect((await second.call("valid", "exec.approval.resolve", { id: at(restored, "payload.id"), decision: "allow-once" })).ok).toBe(true);
    const answers = agent.received.filter((frame) => frame.method === "approval.respond");
    expect(answers.map((answer) => answer.params)).toEqual([
      { session_id: "hermes-stored", choice: "once", prompt_id: "fresh", execution_generation: 4 },
    ]);
  });
});

describe("canonical session recovery", () => {
  it("resets the owned main transcript and reattaches to it after reconnect", async () => {
    let reset = false;
    const fixture = () => ({ ...nativeSnapshot("hermes"), stored_session_id: "owned-session", message_count: reset ? 0 : 1,
      info: { title: reset ? null : "Hermes3D" }, messages: reset ? [] : [{ role: "assistant", text: "Prior conversation" }],
    });
    const agent = await startFakeHermesAgent({
      "session.list": () => ({ sessions: reset ? [{ id: "unrelated", title: "Other viewer" }] : [{ id: "owned-session", title: "Hermes3D" }] }),
      "session.resume": (params) => {
        if (params.session_id === "owned-session" || params.title === "Hermes3D") return fixture();
        throw new Error("Wrong stored session");
      },
      "session.mutate": (params) => {
        expect(params).toMatchObject({ operation: "reset", session_id: "owned-session", expected_revision: 3, expected_generation: 4 });
        reset = true;
        return { target_session_id: "new-transcript", previous_target_session_id: "old-transcript", revision: 4 };
      },
    }, true);
    const first = await openBridge(agent.url);
    const key = "agent:hermes:main";
    expect(at(await first.call("old", "chat.history", { sessionKey: key }), "payload.messages.0.content")).toBe("Prior conversation");
    expect((await first.call("new", "sessions.reset", { key })).ok).toBe(true);
    expect(at(await first.call("blank", "chat.history", { sessionKey: key }), "payload.messages")).toEqual([]);
    expect(agent.received.some((frame) => frame.method === "session.detach")).toBe(false);
    first.upstream.terminate();
    const second = await openBridge(agent.url);
    expect(at(await second.call("reconnected", "chat.history", { sessionKey: key }), "payload.messages")).toEqual([]);
    expect(agent.received.filter((frame) => frame.method === "session.mutate")).toHaveLength(1);
    expect(agent.received.some((frame) => at(frame, "params.session_id") === "unrelated")).toBe(false);
  });

  it("adopts a tools-first external run and reattaches to replay missing deltas", async () => {
    const params = { replay_epoch: "native-epoch", execution_generation: 5, admission_id: "external-gap" };
    const agent = await startFakeHermesAgent({
      "session.resume": () => nativeSnapshot("hermes"),
      "session.events.since": (request, emit) => {
        expect(request).toMatchObject({ session_id: "hermes-stored", last_sequence: 1, replay_epoch: "native-epoch" });
        emit("message.complete", { text: "A recovered reply" }, "hermes-runtime", { ...params, seq: 4 });
        return { events: [
          { type: "message.delta", session_id: "hermes-runtime", payload: { text: "A recovered ", offset: 0 }, ...params, seq: 2 },
          { type: "message.delta", session_id: "hermes-runtime", payload: { text: "reply", offset: 12 }, ...params, seq: 3 },
        ] };
      },
    }, true);
    const bridge = await openBridge(agent.url);
    await bridge.call("attach", "chat.history", { sessionKey: "agent:hermes:hermes-stored" });
    agent.push(nativeEvent("hermes-runtime", "tool.start", { name: "fixture" }, { ...params, seq: 1 }));
    const tool = await bridge.waitFor((frame) => frame.event === "agent" && at(frame, "payload.stream") === "tool", "tool-first run");
    const runId = at(tool, "payload.runId");
    expect(bridge.frames.some((frame) => frame.event === "chat" && at(frame, "payload.runId") === runId)).toBe(true);
    agent.push(nativeEvent("hermes-runtime", "session.replay_gap", {}));
    await bridge.waitFor((frame) => at(frame, "payload.state") === "final", "replayed final");
    expect(bridge.frames.filter((frame) => frame.event === "chat")
      .map((frame) => at(frame, "payload.message.content"))).toEqual(["", "A recovered ", "A recovered reply", "A recovered reply"]);
  });

  it("cancels the exact queued admission without stopping a different generation", async () => {
    const agent = await startFakeHermesAgent({
      "session.create": () => nativeSnapshot("hermes"),
      "prompt.submit": () => ({ status: "queued", admission_id: "queued-fixture" }),
      "prompt.cancel": () => ({ status: "terminal", outcome: "cancelled" }),
    }, true);
    const bridge = await openBridge(agent.url);
    const sessionKey = "agent:hermes:main";
    expect((await bridge.call("submit", "chat.send", { sessionKey, message: "hello", idempotencyKey: "queued-run" })).ok).toBe(true);
    expect(at(await bridge.call("abort", "chat.abort", { sessionKey, runId: "queued-run" }), "payload.aborted")).toBe(1);
    expect(agent.received.find((frame) => frame.method === "prompt.cancel")?.params).toEqual({ session_id: "hermes-stored", admission_id: "queued-fixture" });
    expect(agent.received.some((frame) => frame.method === "session.interrupt")).toBe(false);
    expect(bridge.frames.some((frame) => at(frame, "payload.state") === "aborted")).toBe(true);
  });
});

it("uses the canonical receipt when a prompt acceptance outlives the first bridge connection", async () => {
  const admitted = new Set<unknown>();
  const agent = await startFakeHermesAgent({
    "session.resume": () => nativeSnapshot("hermes"),
    "prompt.submit": (params) => {
      if (admitted.has(params.submission_id)) return { status: "terminal", admission_id: "durable-one" };
      admitted.add(params.submission_id);
      setTimeout(() => agent.disconnect(), 1);
      return new Promise(() => {});
    },
    "prompt.receipt": () => ({ status: "terminal", outcome: "completed", result: { final_response: "Only one answer" } }),
  }, true);
  const request = { sessionKey: "agent:hermes:hermes-stored", idempotencyKey: "one-browser-input", message: "hello" };
  const first = await openBridge(agent.url);
  const disconnect = new Promise((resolve) => first.upstream.once("close", resolve));
  first.send({ type: "req", id: "send-before-disconnect", method: "chat.send", params: request });
  await disconnect;
  const second = await openBridge(agent.url);
  const returned = await second.call("retry-after-disconnect", "chat.send", request);
  expect(returned.payload).toEqual({ status: "terminal", runId: "one-browser-input", text: "Only one answer" });
  expect(admitted.size).toBe(1);
  expect(agent.received.filter((frame) => frame.method === "prompt.submit").map((frame) => at(frame, "params.submission_id")))
    .toEqual(["one-browser-input", "one-browser-input"]);
});

it("binds a queued prompt to its admitted turn after an older session info generation", async () => {
  const agent = await startFakeHermesAgent({
    "session.create": () => nativeSnapshot("hermes"),
    "prompt.submit": (_params, emit) => {
      emit("session.info", { execution_generation: 4 }, "hermes-runtime", { seq: 1, replay_epoch: "native-epoch" });
      emit("message.start", {}, "hermes-runtime", {
        seq: 2, replay_epoch: "native-epoch", admission_id: "durable-queued", execution_generation: 5,
      });
      emit("session.info", {}, "hermes-runtime", { seq: 3, replay_epoch: "native-epoch" });
      emit("message.complete", { text: "App received the native reply" }, "hermes-runtime", {
        seq: 4, replay_epoch: "native-epoch", admission_id: "durable-queued", execution_generation: 5,
      });
      return { status: "queued", admission_id: "durable-queued", execution_generation: null };
    },
  }, true);
  const bridge = await openBridge(agent.url);
  expect((await bridge.call("queued-turn", "chat.send", {
    sessionKey: "agent:hermes:main", idempotencyKey: "app-run", message: "hello",
  })).ok).toBe(true);
  const final = await bridge.waitFor((frame) => at(frame, "payload.state") === "final", "queued turn settled");
  expect(at(final, "payload.runId")).toBe("app-run");
  expect(at(final, "payload.message.content")).toBe("App received the native reply");
});

describe("native reply telemetry", () => {
  it("counts an authority-fenced background child that starts after the parent reply", async () => {
    const agent = await startFakeHermesAgent({
      "profiles.list": () => ({ profiles: nativeProfiles }),
      "session.resume": (params) => nativeSnapshot(params.profile),
    }, true);
    const bridge = await openBridge(agent.url);
    await bridge.call("hello", "connect");
    const sessionKey = "agent:default:main";
    await bridge.call("attach", "chat.history", { sessionKey });
    const push = (type: string, seq: number, payload: Frame = {}, scope: Frame = {}) =>
      agent.push(nativeEvent("default-runtime", type, payload, {
        profile: "default", replay_epoch: "native-epoch", seq, ...scope,
      }));
    const first = { execution_generation: 5, admission_id: "parent" };
    const second = { execution_generation: 6, admission_id: "next" };
    push("message.start", 1, {}, first);
    push("message.complete", 2, { text: "Parent finished" }, first);
    push("subagent.start", 3, { subagent_id: "wrong-profile" }, { profile: "second" });
    push("subagent.start", 3, { subagent_id: "wrong-epoch" }, { replay_epoch: "stale" });
    push("subagent.start", 3, { subagent_id: "detached" }, { profile: undefined });
    push("subagent.start", 3, { subagent_id: "duplicate" });
    push("message.start", 4, {}, second);
    push("message.complete", 5, { status: "error", error: "Later turn failed" }, second);
    push("subagent.complete", 6, { subagent_id: "detached" });
    await bridge.call("flush", "status");
    expect(bridge.frames.filter((frame) => frame.event === "office.subagents").map((frame) => frame.payload))
      .toEqual([{ sessionKey, count: 1 }, { sessionKey, count: 0 }]);
  });

  it("clears observed children when the native replay epoch changes on history reconnect", async () => {
    let epoch = "native-epoch";
    const agent = await startFakeHermesAgent({
      "session.resume": () => ({ ...nativeSnapshot("hermes"), replay_epoch: epoch }),
    }, true);
    const bridge = await openBridge(agent.url);
    const sessionKey = "agent:hermes:main";
    await bridge.call("attach", "chat.history", { sessionKey });
    agent.push(nativeEvent("hermes-runtime", "subagent.start", { subagent_id: "prior-child" }, {
      replay_epoch: epoch, seq: 1,
    }));
    await bridge.waitFor((frame) => frame.event === "office.subagents" && at(frame, "payload.count") === 1, "child starts");
    epoch = "changed";
    await bridge.call("resumed", "chat.history", { sessionKey });
    await bridge.waitFor((frame) => frame.event === "office.subagents" && at(frame, "payload.count") === 0, "old epoch cleared");
  });

  it("counts real children for the correct profile and run and attaches only final per-turn output tokens", async () => {
    const agent = await startFakeHermesAgent({
      "profiles.list": () => ({ profiles: nativeProfiles }),
      "session.resume": (params) => nativeSnapshot(params.profile),
    }, true);
    const bridge = await openBridge(agent.url);
    await bridge.call("hello", "connect");
    await bridge.call("first", "chat.history", { sessionKey: "agent:default:main" });
    await bridge.call("second", "chat.history", { sessionKey: "agent:second:main" });
    const push = (profile: string, generation: number, seq: number, type: string, payload: Frame = {}) => {
      agent.push(nativeEvent(`${profile}-runtime`, type, payload, {
        profile, replay_epoch: "native-epoch", seq,
        ...(generation ? { execution_generation: generation, admission_id: `${profile}-${generation}` } : {}),
      }));
    };
    const usage = { total: 901, output: 112, calls: 9, active_subagents: 20 };
    push("default", 5, 1, "message.start");
    push("second", 5, 1, "message.start");
    push("default", 5, 2, "tool.start", { name: "delegate_task" });
    push("default", 5, 3, "subagent.start", { subagent_id: "a" });
    push("default", 5, 3, "subagent.start", { subagent_id: "replayed" });
    push("default", 5, 4, "subagent.start", { subagent_id: "a" });
    push("default", 5, 5, "subagent.start", { subagent_id: "b" });
    push("second", 5, 2, "subagent.start", { subagent_id: "a" });
    push("default", 5, 6, "session.usage", { last_turn_tokens: 7, usage });
    push("default", 4, 7, "session.usage", { last_turn_tokens: 80, usage });
    push("default", 5, 8, "subagent.complete", { subagent_id: "a" });
    push("default", 5, 9, "subagent.start", { subagent_id: "a" });
    push("default", 5, 10, "message.complete", { text: "First reply", usage });
    const final = await bridge.waitFor((frame) => at(frame, "payload.state") === "final", "first reply");
    expect(at(final, "payload.outputTokens")).toBe(7);
    push("default", 6, 11, "message.start");
    push("default", 6, 12, "subagent.start", { subagent_id: "new" });
    push("default", 0, 13, "subagent.complete", { subagent_id: "b" });
    push("default", 6, 14, "session.usage", { last_turn_tokens: 12, usage });
    push("default", 6, 15, "message.complete", { text: "Second reply", usage: { ...usage, calls: 10 } });
    push("second", 5, 3, "message.complete", { status: "error", error: "Failed", usage });
    push("default", 0, 16, "subagent.complete", { subagent_id: "new" });
    await bridge.call("flush", "status");
    expect(bridge.frames.filter((frame) => frame.event === "office.subagents").map((frame) => frame.payload)).toEqual([
      { sessionKey: "agent:default:main", count: 1 },
      { sessionKey: "agent:default:main", count: 2 },
      { sessionKey: "agent:second:main", count: 1 },
      { sessionKey: "agent:default:main", count: 1 },
      { sessionKey: "agent:default:main", count: 2 },
      { sessionKey: "agent:default:main", count: 1 },
      { sessionKey: "agent:second:main", count: 0 },
      { sessionKey: "agent:default:main", count: 0 },
    ]);
    expect(bridge.frames.filter((frame) => at(frame, "payload.state") === "final")
      .map((frame) => [at(frame, "payload.message.content"), at(frame, "payload.outputTokens")]))
      .toEqual([["First reply", 7], ["Second reply", undefined]]);
  });

  it("clears live counts and does not reuse usage across a replay gap or an interruption", async () => {
    const agent = await startFakeHermesAgent({
      "session.resume": () => nativeSnapshot("hermes"),
      "session.events.since": () => ({ snapshot_required: true }),
      "session.interrupt": () => ({ interrupted: true }),
    }, true);
    const bridge = await openBridge(agent.url);
    const sessionKey = "agent:hermes:main";
    await bridge.call("attach", "chat.history", { sessionKey });
    const push = (generation: number, seq: number, type: string, payload: Frame = {}) => {
      agent.push(nativeEvent("hermes-runtime", type, payload, {
        execution_generation: generation, admission_id: `reply-${generation}`, seq, replay_epoch: "native-epoch",
      }));
    };
    const usage = { total: 80, output: 14, calls: 2 };
    push(5, 1, "message.start");
    push(5, 2, "subagent.start", { subagent_id: "before-gap" });
    push(5, 3, "session.usage", { last_turn_tokens: 12, usage });
    push(5, 4, "session.replay_gap");
    await bridge.waitFor((frame) => frame.event === "office.subagents" && at(frame, "payload.count") === 0, "gap clear");
    push(5, 5, "message.complete", { text: "Recovered", usage });
    push(6, 6, "message.start");
    push(6, 7, "subagent.start", { subagent_id: "before-stop" });
    push(6, 8, "session.usage", { last_turn_tokens: 12, usage });
    await bridge.waitFor((frame) => at(frame, "payload.runId") === `hermes:${sessionKey}:reply-6`, "second run");
    expect(at(await bridge.call("stop", "chat.abort", { sessionKey, runId: `hermes:${sessionKey}:reply-6` }), "payload.aborted")).toBe(1);
    push(6, 9, "subagent.start", { subagent_id: "late" });
    push(6, 10, "message.complete", { text: "Interrupted", usage });
    await bridge.waitFor((frame) => at(frame, "payload.state") === "aborted", "abort");
    expect(bridge.frames.filter((frame) => frame.event === "office.subagents").map((frame) => at(frame, "payload.count")))
      .toEqual([1, 0, 1, 0]);
    expect(bridge.frames.some((frame) => at(frame, "payload.outputTokens") !== undefined)).toBe(false);
  });
});
