// @vitest-environment node

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { createGatewayAgent } from "@/lib/gateway/agentConfig";
import { writeGatewayAgentFiles } from "@/lib/gateway/agentFiles";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import type { GatewayHelloOk } from "@/lib/gateway/protocol/GatewayBrowserClient";
import { applyCreateAgentBootstrapPermissions, CREATE_AGENT_DEFAULT_PERMISSIONS, runCreateAgentBootstrapOperation }
  from "@/features/agents/operations/createAgentBootstrapOperation";
import { deleteAgentRecordViaStudio, deleteAgentViaStudio } from "@/features/agents/operations/deleteAgentOperation";
import { applySessionSettingMutation } from "@/features/agents/state/sessionSettingsMutations";
import { resolveAgentsListFromHelloSnapshot } from "@/features/agents/operations/agentFleetHydration";
import { runCompanyBootstrapOperation } from "@/features/company-builder/operations/companyBootstrapOperation";
import { parseCompanyPlanFromAssistantText } from "@/features/company-builder/planning";

const ADAPTER = path.resolve("server/hermes-gateway-adapter.js");
const PRIMARY = "agent:hermes:main";
const MODEL = "local/fixture:latest";
const TOKEN = "test-adapter-token";
const STATE_NAME = "hermes3d-adapter-state.json";
const cleanup: Array<() => Promise<void> | void> = [];

type Frame = {
  type: string;
  id?: string;
  event?: string;
  ok?: boolean;
  error?: { code: string; message: string };
  payload?: Record<string, unknown>;
};

type CompletionRequest = {
  model: string;
  stream: boolean;
  messages: Array<{ role: string; content: string }>;
};

function temporaryDirectory() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hermes3d-standalone-test-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function stopChild(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM") {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill(signal);
  await exited;
}

async function adapter(home: string, upstreamUrl: string, preload?: string, environment = {}) {
  const child = spawn(process.execPath, [...(preload ? ["--require", preload] : []), ADAPTER], {
    cwd: home,
    env: { ...process.env, HOME: home, HERMES_API_URL: upstreamUrl, HERMES_MODEL: MODEL,
      HERMES_ADAPTER_PORT: "0", HERMES_ADAPTER_HOST: "127.0.0.1", HERMES_ADAPTER_TOKEN: TOKEN,
      HERMES_ADAPTER_STATE_DIR: path.join(home, "standalone"), HERMES_API_KEY: "", HERMES_ADAPTER_TEAM_RUNS: "0",
      ...environment },
    stdio: ["ignore", "pipe", "pipe"],
  });
  cleanup.push(() => stopChild(child));
  let output = "";
  const ready = await new Promise<{ url: string } | { error: string }>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Adapter never became ready. ${output}`)), 4_000);
    const receive = (chunk: Buffer) => {
      output += chunk.toString();
      const address = output.match(/Listening on (ws:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (address) { clearTimeout(timeout); resolve({ url: address }); }
    };
    child.stdout?.on("data", receive);
    child.stderr?.on("data", receive);
    child.once("close", () => { clearTimeout(timeout); resolve({ error: output }); });
    child.once("error", reject);
  });
  return { ...ready, child };
}

async function start(home: string, upstreamUrl: string, preload?: string, environment?: Record<string, string>) {
  const result = await adapter(home, upstreamUrl, preload, environment);
  if ("error" in result) throw new Error(result.error);
  return result;
}

async function connect(url: string, token = TOKEN) {
  const ws = new WebSocket(url);
  let nextId = 0;
  const frames: Frame[] = [];
  const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const closed = once(ws, "close");
  const close = async () => { ws.terminate(); await closed; };
  cleanup.push(close);
  ws.on("message", (data) => {
    const frame = JSON.parse(String(data)) as Frame;
    frames.push(frame);
    const request = frame.id && pending.get(frame.id);
    if (!request || frame.id === undefined) return;
    pending.delete(frame.id);
    if (frame.ok) request.resolve(frame.payload);
    else request.reject(Object.assign(new Error(frame.error?.message), { code: frame.error?.code }));
  });
  ws.on("close", () => {
    for (const request of pending.values()) request.reject(new Error("adapter connection closed"));
    pending.clear();
  });
  await once(ws, "open");
  const call = <T>(method: string, params = {}) => {
    const id = `req-${++nextId}`;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      ws.send(JSON.stringify({ type: "req", id, method, params }));
    });
  };
  const hello = await call<GatewayHelloOk & { features: { methods: string[]; events: string[] } }>("connect", { auth: { token } });
  const event = async (name: string, expected: object) => vi.waitFor(() => {
    const found = frames.find((entry) => entry.event === name && Object.entries(expected)
      .every(([key, value]) => Object.is(value, entry.payload?.[key])));
    expect(found).toBeDefined();
    return found!.payload!;
  }, { interval: 10, timeout: 2_500 });
  return { call, close, event, frames, hello };
}

async function fixture(handler: (req: IncomingMessage, res: ServerResponse, body: unknown) => unknown) {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url === "/v1/models") {
        return json(res, { data: [MODEL, "local/alternative:v2", "foo", "hermes/foo"].map((id) => ({ id })) });
      }
      let raw = "";
      for await (const chunk of req) raw += String(chunk);
      await handler(req, res, raw ? JSON.parse(raw) : {});
    } catch (error) {
      if (!res.headersSent) { res.statusCode = 500; json(res, { error: { message: String(error) } }); }
      else res.destroy();
    }
  });
  const ready = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await ready;
  cleanup.push(async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP server");
  return `http://127.0.0.1:${address.port}`;
}

function json(res: ServerResponse, body: object) {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

function sse(res: ServerResponse) {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
  res.flushHeaders();
}

function data(res: ServerResponse, body: object, event?: string) {
  res.write(`${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(body)}\n\n`);
}

function finish(res: ServerResponse, content: string) {
  data(res, { choices: [{ delta: { content }, finish_reason: "stop" }] });
  res.end("data: [DONE]\n\n");
}

function selection(agentId: string) {
  return `agent:${agentId}:main`;
}

async function createAgent(client: Awaited<ReturnType<typeof connect>>, name: string) {
  return (await client.call<{ agentId: string }>("agents.create", { name })).agentId;
}

function send(client: Awaited<ReturnType<typeof connect>>, sessionKey: string, runId: string, message: string) {
  return client.call("chat.send", { sessionKey, idempotencyKey: runId, message });
}

afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

describe("standalone adapter persistence", () => {
  it("creates standalone agents through the Office and Agents workflows using the negotiated gateway", async () => {
    const home = temporaryDirectory();
    const process = await start(home, "http://127.0.0.1:1");
    const live = await connect(process.url);
    const call = vi.fn(live.call);
    const getLastHello = () => live.hello;
    const client = { call, getLastHello } as unknown as GatewayClient;
    const office = await createGatewayAgent({ client, name: "Office Agent" });
    await writeGatewayAgentFiles({ client, agentId: office.id, files: { "IDENTITY.md": "Name: Office Agent" } });
    expect(office.workspace).toBe(path.join(home, ".hermes", `workspace-${office.id}`));
    await expect(live.call("agents.files.get", { agentId: office.id, name: "IDENTITY.md" }))
      .resolves.toEqual({ file: { content: "Name: Office Agent" } });

    const agentsPage = await createGatewayAgent({ client, name: "Agents Page Agent" });
    const commands = await runCreateAgentBootstrapOperation({
      completion: { agentId: agentsPage.id, agentName: "Agents Page Agent" }, focusedAgentId: null,
      loadAgents: async () => {},
      findAgentById: (id) => ({ agentId: id, sessionKey: selection(id) }),
      applyDefaultPermissions: ({ agentId, sessionKey }) => applyCreateAgentBootstrapPermissions({
        client, agentId, sessionKey, draft: CREATE_AGENT_DEFAULT_PERMISSIONS, loadAgents: async () => {},
      }),
      refreshGatewayConfigSnapshot: async () => undefined,
    });
    expect(commands).toContainEqual({ kind: "select-agent", agentId: agentsPage.id });
    expect(commands).not.toContainEqual(expect.objectContaining({ kind: "set-global-error" }));
    const fetchJson = vi.fn();
    await deleteAgentViaStudio({ client, agentId: office.id, fetchJson });
    await deleteAgentRecordViaStudio({ client, agentId: agentsPage.id });
    expect(fetchJson).not.toHaveBeenCalled();
    expect(call.mock.calls).toEqual([
      ["agents.create", { name: "Office Agent" }],
      ["agents.files.set", { agentId: office.id, name: "IDENTITY.md", content: "Name: Office Agent" }],
      ["agents.files.get", { agentId: office.id, name: "IDENTITY.md" }],
      ["agents.create", { name: "Agents Page Agent" }],
      ["agents.delete", { agentId: office.id }], ["agents.delete", { agentId: agentsPage.id }],
    ]);
    await expect(live.call("agents.list")).resolves.toMatchObject({ agents: [{ id: "hermes" }] });
  });

  it("reuses the negotiated company primary and deletes only the replaceable standalone agents", async () => {
    const process = await start(temporaryDirectory(), "http://127.0.0.1:1");
    const live = await connect(process.url);
    const client = { call: live.call, getLastHello: () => live.hello } as unknown as GatewayClient;
    const disposable = await createGatewayAgent({ client, name: "Replaceable" });
    const primaryAgentId = resolveAgentsListFromHelloSnapshot(live.hello.snapshot)?.defaultId;
    expect(primaryAgentId).toBe("hermes");
    const plan = parseCompanyPlanFromAssistantText(JSON.stringify({ companyName: "Mock office", summary: "One role",
      roles: [{ title: "Coordinator", purpose: "Coordinate the office", commandMode: "ask" }],
    }));
    const deleteExistingAgent = vi.fn(async (id: string) => { await deleteAgentViaStudio({ client, agentId: id }); });
    const createAgent = vi.fn((name: string) => createGatewayAgent({ client, name }));
    const selected = await runCompanyBootstrapOperation({
      input: { businessDescription: "Office", improvedBrief: "" }, plan, primaryAgentId,
      existingAgentIds: [primaryAgentId!, disposable.id], deleteExistingAgent, createAgent,
      renameAgent: async (id, name) => { await live.call("agents.update", { agentId: id, name }); },
      writeAgentFiles: (agentId, files) => writeGatewayAgentFiles({ client, agentId, files }),
      saveAvatar: () => {}, loadAgents: async () => {},
      findAgentById: (agentId) => ({ agentId, sessionKey: selection(agentId) }),
      resetAgentSession: async (_agentId, key) => { await live.call("sessions.reset", { key }); },
      applyPermissions: (agentId, sessionKey) => applyCreateAgentBootstrapPermissions({
        client, agentId, sessionKey, draft: CREATE_AGENT_DEFAULT_PERMISSIONS, loadAgents: async () => {},
      }),
      persistSnapshot: () => {}, setOfficeTitle: () => {}, selectAgent: () => {}, setStatusLine: () => {},
    });
    expect(deleteExistingAgent.mock.calls).toEqual([[disposable.id]]);
    expect(createAgent).not.toHaveBeenCalled();
    expect(selected).toEqual(["hermes"]);
    await expect(live.call("agents.list")).resolves.toMatchObject({ agents: [{ id: "hermes", name: "Coordinator" }] });
  });

  it("migrates history and survives SIGKILL after acknowledged concurrent writes and chat", async () => {
    const home = temporaryDirectory();
    const legacy = path.join(home, ".hermes", "hermes3d-history.json");
    fs.mkdirSync(path.dirname(legacy));
    const old = [{ role: "assistant", content: "previous message" }, { role: "user", content: "canonical message" }];
    fs.writeFileSync(legacy, JSON.stringify({ [PRIMARY]: [old[1]], main: [old[0]] }));
    const outbound: CompletionRequest[] = [];
    const upstream = await fixture((_req, res, body) => {
      outbound.push(body as CompletionRequest);
      sse(res);
      finish(res, "durable response");
    });
    const first = await start(home, upstream);
    const client = await connect(first.url);
    const agentId = await createAgent(client, "Specialist");
    const key = selection(agentId);
    expect(client.hello.features.methods).not.toContain("cron.run");
    await expect(client.call("cron.run", { id: "missing" })).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(client.call("skills.update", { name: "disabled-skill", enabled: false })).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(client.call("sessions.patch", { key, execSecurity: "deny" })).rejects.toMatchObject({ code: "UNSUPPORTED" });
    await expect(client.call("agents.files.set", { agentId, name: "SKILL.md", content: "excluded skill" })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    await Promise.all([
      client.call("agents.files.set", { agentId, name: "AGENTS.md", content: "Active agent instructions" }),
      client.call("agents.update", { agentId, role: "Operations" }),
      client.call("sessions.patch", { key, model: "hermes/local/alternative:v2" }),
      client.call("agents.files.set", { agentId, name: "SOUL.md", content: "Second role file" }),
    ]);
    await send(client, key, "persisted-run", "retain this");
    await client.event("chat", { runId: "persisted-run", state: "final" });
    await stopChild(first.child, "SIGKILL");
    const disk = path.join(home, "standalone", STATE_NAME);
    expect(JSON.parse(fs.readFileSync(disk, "utf8"))).toMatchObject({ version: 2 });
    if (process.platform !== "win32") expect(fs.statSync(disk).mode & 0o777).toBe(0o600);
    expect(outbound).toHaveLength(1);
    expect(outbound[0].model).toBe("local/alternative:v2");
    expect(outbound[0].messages[0].content).toContain("Active agent instructions");
    expect(outbound[0].messages[0].content).not.toContain("excluded skill");

    const second = await start(home, upstream);
    const restarted = await connect(second.url);
    await expect(restarted.call("agents.list")).resolves.toMatchObject({ agents: expect.arrayContaining([
      expect.objectContaining({ id: agentId, role: "Operations" }),
    ]) });
    await expect(restarted.call("agents.files.get", { agentId, name: "AGENTS.md" })).resolves
      .toEqual({ file: { content: "Active agent instructions" } });
    await expect(restarted.call("sessions.patch", { key })).resolves.toMatchObject({
      resolved: { model: "local/alternative:v2" },
    });
    await expect(restarted.call("sessions.patch", { key, model: "missing" })).rejects.toMatchObject({ code: "MODEL_UNAVAILABLE" });
    await expect(restarted.call("sessions.patch", { key })).resolves.toMatchObject({ resolved: { model: "local/alternative:v2" } });
    await expect(restarted.call("chat.history", { sessionKey: PRIMARY })).resolves.toMatchObject({ messages: old });
    await expect(restarted.call("chat.history", { sessionKey: key })).resolves.toMatchObject({ messages: [
      { role: "user", content: "retain this" }, { role: "assistant", content: "durable response" },
    ] });
    await expect(send(restarted, key, "persisted-run", "retain this")).resolves.toEqual({ runId: "persisted-run", status: "completed" });
    await expect(send(restarted, key, "persisted-run", "different")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(outbound).toHaveLength(1);
    await restarted.call("sessions.reset", { key: PRIMARY });
    await stopChild(second.child, "SIGKILL");
    const third = await start(home, upstream);
    const cleared = await connect(third.url);
    await expect(cleared.call("chat.history", { sessionKey: PRIMARY })).resolves.toMatchObject({ messages: [] });
  });

  it("passes the exact model selected in Studio and rejects unsupported reasoning updates", async () => {
    const chosen: string[] = [];
    const upstream = await fixture((_req, res, body) => {
      chosen.push((body as CompletionRequest).model);
      sse(res);
      finish(res, "Selected model replied");
    });
    const process = await start(temporaryDirectory(), upstream);
    const live = await connect(process.url);
    const client = { call: live.call, getLastHello: () => live.hello } as unknown as GatewayClient;
    const dispatch = vi.fn();
    for (const [index, model] of ["hermes/foo", "hermes/hermes/foo"].entries()) {
      await applySessionSettingMutation({ client, agents: [], dispatch, field: "model", value: model,
        requireModelConfirmation: true, agentId: "hermes", sessionKey: PRIMARY });
      expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ patch: expect.objectContaining({ model }) }));
      await send(live, PRIMARY, `selected-${index}`, "Reply");
      await live.event("chat", { runId: `selected-${index}`, state: "final" });
    }
    expect(chosen).toEqual(["foo", "hermes/foo"]);
    await expect(live.call("sessions.patch", { key: PRIMARY, thinkingLevel: "high" })).rejects.toMatchObject({ code: "UNSUPPORTED" });
  });

  it("quarantines corrupt state, refuses unknown versions, and excludes another writer", async () => {
    const home = temporaryDirectory();
    const directory = path.join(home, "standalone");
    fs.mkdirSync(directory);
    const disk = path.join(directory, STATE_NAME);
    fs.writeFileSync(disk, '{"version":2,"agentRegistry":[["private"');
    const initialized = await start(home, "http://127.0.0.1:1");
    const client = await connect(initialized.url);
    const restored = await createAgent(client, "After recovery");
    const refused = await adapter(home, "http://127.0.0.1:1");
    expect(refused).toMatchObject({ error: expect.stringContaining("writer lock") });
    const quarantine = fs.readdirSync(directory).find((name) => name.startsWith(`${STATE_NAME}.corrupt-`));
    expect(quarantine).toBeTruthy();
    expect(fs.readFileSync(path.join(directory, quarantine!), "utf8")).toContain("private");
    await stopChild(initialized.child);
    const futureSnapshot = '{"version":500}';
    fs.writeFileSync(disk, futureSnapshot);
    const unknownVersion = await adapter(home, "http://127.0.0.1:1");
    expect(unknownVersion).toMatchObject({ error: expect.stringContaining("Unsupported adapter state version") });
    expect(fs.readFileSync(disk, "utf8")).toBe(futureSnapshot);
    expect(restored).toMatch(/^after-recovery-/);
  });

  it("retains the previous snapshot if the process dies before rename", async () => {
    if (process.platform === "win32") return;
    const home = temporaryDirectory();
    const upstream = "http://127.0.0.1:1";
    const initial = await start(home, upstream);
    const before = await connect(initial.url);
    const survivor = await createAgent(before, "Original");
    await stopChild(initial.child);
    const crash = path.join(home, "pre-rename.cjs");
    fs.writeFileSync(crash, `const fs = require('fs');
      const rename = fs.renameSync;
      fs.renameSync = (src, dst) => {
        if (src.endsWith('.tmp') && dst.endsWith('${STATE_NAME}')) process.kill(process.pid, 'SIGKILL');
        rename(src, dst);
      };`);
    const injected = await start(home, upstream, crash);
    const during = await connect(injected.url);
    await expect(during.call("agents.update", { agentId: survivor, name: "Interrupted" })).rejects.toThrow("connection closed");
    const directory = path.join(home, "standalone");
    expect(fs.readdirSync(directory).some((file) => file.endsWith(".tmp"))).toBe(true);
    const restarted = await start(home, upstream);
    const after = await connect(restarted.url);
    await expect(after.call("agents.list")).resolves.toMatchObject({ agents: expect.arrayContaining([
      expect.objectContaining({ id: survivor, name: "Original" }),
    ]) });
    expect(fs.readdirSync(directory).some((file) => file.endsWith(".tmp"))).toBe(false);
  });

  it("preserves version 1 records and keeps a failed write out of live state", async () => {
    const home = temporaryDirectory();
    const directory = path.join(home, "standalone");
    const stateFile = path.join(directory, STATE_NAME);
    const job = { id: "historical-job", name: "Preserved definition" };
    fs.mkdirSync(directory);
    fs.writeFileSync(stateFile, JSON.stringify({
      version: 1, agentRegistry: [], agentFiles: [["hermes/SOUL.md", "prior content"]], sessionSettings: [],
      cronJobs: [[job.id, job]],
    }));
    const process = await start(home, "http://127.0.0.1:1");
    const client = await connect(process.url);
    expect(JSON.parse(fs.readFileSync(stateFile, "utf8"))).toMatchObject({ version: 2, cronJobs: [[job.id, job]] });
    fs.renameSync(stateFile, `${stateFile}.test-backup`);
    fs.mkdirSync(stateFile);
    await expect(client.call("agents.files.set", { agentId: "hermes", name: "SOUL.md", content: "unwritten" }))
      .rejects.toMatchObject({ code: "internal_error" });
    await expect(client.call("agents.files.get", { agentId: "hermes", name: "SOUL.md" }))
      .resolves.toEqual({ file: { content: "prior content" } });
    fs.rmdirSync(stateFile);
    fs.renameSync(`${stateFile}.test-backup`, stateFile);
    await expect(client.call("agents.files.set", { agentId: "hermes", name: "SOUL.md", content: "retry" }))
      .resolves.toEqual({ file: { content: "retry" } });
  });
});

describe("standalone adapter streams", () => {
  it("handles fragmented SSE, empty completion, nonstream JSON and broken streams without replaying requests", async () => {
    const requests: string[] = [];
    const upstream = await fixture(async (_req, res, body) => {
      const input = (body as CompletionRequest).messages.at(-1)!.content;
      requests.push(input);
      if (input === "json") return json(res, { choices: [{ message: { content: "JSON response" }, finish_reason: "stop" }] });
      sse(res);
      if (input === "truncated") { data(res, { choices: [{ delta: { content: "unfinished" } }] }); return res.end(); }
      if (input === "empty") return finish(res, "");
      const bodyBytes = Buffer.from('data:{"choices":[{"delta":{"content":"Hoi 🌍"},"finish_reason":"stop"}]}\r\n\r\n');
      const partial = bodyBytes.indexOf(Buffer.from("🌍")) + 2;
      res.write(bodyBytes.subarray(0, partial));
      await new Promise((resolve) => setTimeout(resolve, 10));
      res.write(bodyBytes.subarray(partial, bodyBytes.length - 1));
      await new Promise((resolve) => setTimeout(resolve, 10));
      res.end(bodyBytes.subarray(bodyBytes.length - 1));
    });
    const process = await start(temporaryDirectory(), upstream);
    const client = await connect(process.url);
    for (const input of ["empty", "utf8", "truncated", "json"]) {
      await send(client, PRIMARY, input, input);
      const outcome = await client.event("chat", { runId: input, state: input === "truncated" ? "error" : "final" });
      if (input === "utf8") expect(outcome).toHaveProperty("message.content", "Hoi 🌍");
      if (input === "json") expect(outcome).toHaveProperty("message.content", "JSON response");
    }
    expect(requests).toEqual(["empty", "utf8", "truncated", "json"]);
  });

  it("preserves a pending approval through disconnect and acknowledges each exact decision", async () => {
    const approvals = new Map<string, ServerResponse>();
    const posted: Array<{ run: string; body: Record<string, unknown> }> = [];
    const upstream = await fixture(async (req, res, body) => {
      if (req.url?.endsWith("/approval")) {
        const run = req.url.split("/")[3];
        const answer = body as Record<string, unknown>;
        posted.push({ run, body: answer });
        if (posted.length === 1) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          return json(res, { run_id: "wrong", resolved: 1 });
        }
        const current = approvals.get(run)!;
        finish(current, "Acknowledged");
        if (run === "canonical") {
          return json(res, { run_id: run, prompt_id: answer.request_id, status: "resolved" });
        }
        return json(res, { run_id: run, ...answer, resolved: 1 });
      }
      const run = (body as CompletionRequest).messages.at(-1)!.content;
      const canonical = run === "canonical";
      approvals.set(run, res);
      sse(res);
      const request = {
        run_id: run, request_id: "same-request-id", command: run,
        choices: canonical ? ["once", "always", "deny"] : ["once", "deny"],
        ...(canonical ? { execution_generation: 3 } : {}),
      };
      data(res, request, "approval.request");
      data(res, request, "approval.request");
    });
    const process = await start(temporaryDirectory(), upstream);
    const initial = await connect(process.url);
    const secondary = selection(await createAgent(initial, "Secondary"));
    await send(initial, PRIMARY, "legacy-run", "legacy");
    await send(initial, secondary, "canonical-run", "canonical");
    await vi.waitFor(() => expect(initial.frames.filter((frame) => frame.event === "exec.approval.requested")).toHaveLength(2));
    const prompts = initial.frames.filter((frame) => frame.event === "exec.approval.requested").map(({ payload }) => payload!);
    const legacy = prompts.find((prompt) => (prompt.request as { sessionKey: string }).sessionKey === PRIMARY)!;
    const canonical = prompts.find((prompt) => (prompt.request as { sessionKey: string }).sessionKey === secondary)!;
    expect(legacy).toMatchObject({ decisions: ["allow-once", "deny"], managedByBackend: true });
    expect(canonical).toMatchObject({ decisions: ["allow-once", "allow-always", "deny"], managedByBackend: true });
    await initial.close();

    const client = await connect(process.url);
    await client.event("exec.approval.requested", { id: legacy.id });
    await client.event("exec.approval.requested", { id: canonical.id });
    const answer = (id: unknown, decision: string) => client.call("exec.approval.resolve", { id, decision });
    await expect(answer(legacy.id, "allow-everything")).rejects.toMatchObject({ code: "INVALID_DECISION" });
    await expect(answer(legacy.id, "allow-always")).rejects.toMatchObject({ code: "UNSUPPORTED_DECISION" });
    const failed = expect(answer(legacy.id, "allow-once")).rejects.toMatchObject({ code: "APPROVAL_FAILED" });
    await expect(answer(legacy.id, "deny")).rejects.toMatchObject({ code: "APPROVAL_BUSY" });
    await failed;
    await expect(answer(legacy.id, "allow-once")).resolves.toEqual({ ok: true });
    await client.event("exec.approval.resolved", { id: legacy.id, decision: "allow-once" });
    await expect(answer(canonical.id, "allow-always")).resolves.toEqual({ ok: true });
    await client.event("exec.approval.resolved", { id: canonical.id, decision: "allow-always" });
    await expect(answer(canonical.id, "deny")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(posted).toEqual([
      { run: "legacy", body: { request_id: "same-request-id", choice: "once" } },
      { run: "legacy", body: { request_id: "same-request-id", choice: "once" } },
      { run: "canonical", body: { request_id: "same-request-id", execution_generation: 3, choice: "always" } },
    ]);
  });

  it("acknowledges deny and expires unanswered approvals without forwarding late decisions", async () => {
    const runs = new Map<string, ServerResponse>();
    const posted: unknown[] = [];
    const upstream = await fixture((req, res, body) => {
      if (req.url?.endsWith("/approval")) {
        const runId = req.url.split("/")[3];
        posted.push(body);
        json(res, { run_id: runId, ...(body as object), resolved: 1 });
        return finish(runs.get(runId)!, "denied");
      }
      const runId = (body as CompletionRequest).messages.at(-1)!.content;
      runs.set(runId, res);
      sse(res);
      data(res, { run_id: runId, request_id: "exact", command: runId,
        ...(runId === "expire" ? { timeout_s: 0.1 } : {}) }, "approval.request");
    });
    const process = await start(temporaryDirectory(), upstream);
    const client = await connect(process.url);
    await send(client, PRIMARY, "denied", "deny");
    const deny = await client.event("exec.approval.requested", { managedByBackend: true });
    await expect(client.call("exec.approval.resolve", { id: deny.id, decision: "deny" })).resolves.toEqual({ ok: true });
    await client.event("chat", { runId: "denied", state: "final" });
    await send(client, PRIMARY, "expired", "expire");
    const expired = await client.event("exec.approval.resolved", { resolvedBy: "timeout" });
    await expect(client.call("exec.approval.resolve", { id: expired.id, decision: "deny" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(posted).toEqual([{ request_id: "exact", choice: "deny" }]);
    finish(runs.get("expire")!, "timed out upstream");
    await client.event("chat", { runId: "expired", state: "final" });
  });

  it("shares the specialist lock with delegated work and releases both locks on parent abort", async () => {
    const requests: string[] = [];
    let delegateClosed = false;
    const upstream = await fixture((_req, res, body) => {
      const last = (body as CompletionRequest).messages.at(-1)!;
      const input = last.content;
      requests.push(input);
      sse(res);
      if (input === "delegate") {
        data(res, { choices: [{ finish_reason: "tool_calls", delta: {
          tool_calls: [{ index: 0, id: "local-tool", function: { name: "delegate_task",
            arguments: JSON.stringify({ agent_id: target, message: "work" }) } }],
        } }] });
        return res.end("data: [DONE]\n\n");
      }
      if (input === "work") {
        res.on("close", () => { delegateClosed = true; });
        return;
      }
      finish(res, "Available again");
    });
    const process = await start(temporaryDirectory(), upstream);
    const client = await connect(process.url);
    const target = await createAgent(client, "Delegate");
    await send(client, PRIMARY, "delegator", "delegate");
    await vi.waitFor(() => expect(requests).toEqual(["delegate", "work"]));
    await expect(send(client, selection(target), "specialist", "available")).rejects.toMatchObject({ code: "BUSY" });
    await client.call("chat.abort", { runId: "delegator" });
    await client.event("chat", { runId: "delegator", state: "aborted" });
    await vi.waitFor(() => expect(delegateClosed).toBe(true));
    await send(client, selection(target), "specialist", "available");
    await client.event("chat", { runId: "specialist", state: "final" });
    expect(requests).toEqual(["delegate", "work", "available"]);
  });

  it("cancels the upstream stream, clears approval and lock, and never repeats an uncertain run", async () => {
    let completionRequests = 0;
    let upstreamClosed = false;
    const upstream = await fixture((_req, res, body) => {
      completionRequests++;
      sse(res);
      const content = (body as CompletionRequest).messages.at(-1)!.content;
      if (content === "done") return finish(res, "New work");
      res.on("close", () => { upstreamClosed = true; });
      data(res, { run_id: content, request_id: "exact", command: content }, "approval.request");
    });
    const home = temporaryDirectory();
    const original = await start(home, upstream);
    const client = await connect(original.url);
    await send(client, PRIMARY, "run-abort", "abort");
    const approval = await client.event("exec.approval.requested", { managedByBackend: true });
    await expect(send(client, PRIMARY, "run-abort", "abort")).resolves.toMatchObject({ status: "in_flight" });
    await expect(send(client, PRIMARY, "parallel", "done")).rejects.toMatchObject({ code: "BUSY" });
    await expect(client.call("sessions.reset", { key: PRIMARY })).rejects.toMatchObject({ code: "BUSY" });
    await expect(client.call("chat.abort", { sessionKey: PRIMARY, runId: "run-abort" })).resolves.toMatchObject({ aborted: 1 });
    await client.event("exec.approval.resolved", { id: approval.id, decision: "cancelled" });
    await client.event("chat", { runId: "run-abort", state: "aborted" });
    await vi.waitFor(() => expect(upstreamClosed).toBe(true));
    await expect(client.call("exec.approval.resolve", { id: approval.id, decision: "deny" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(client.call("chat.history", { sessionKey: PRIMARY })).resolves.toMatchObject({ messages: [] });
    await send(client, PRIMARY, "after-abort", "done");
    await client.event("chat", { runId: "after-abort", state: "final" });
    await send(client, PRIMARY, "interrupted", "hold");
    await vi.waitFor(() => expect(completionRequests).toBe(3));
    await stopChild(original.child, "SIGKILL");
    const restarted = await start(home, upstream);
    const verified = await connect(restarted.url);
    await expect(send(verified, PRIMARY, "interrupted", "hold")).rejects.toMatchObject({ code: "RUN_INTERRUPTED" });
    await expect(verified.call("agent.wait", { runId: "interrupted" })).resolves.toEqual({ status: "error" });
    expect(completionRequests).toBe(3);
  });
});

describe("standalone team runs", () => {
  const enabled = { HERMES_ADAPTER_TEAM_RUNS: "1" };
  type TeamRun = {
    runId: string;
    status: string;
    members: Array<{ agentId: string; runId: string; status: string; response?: string }>;
  };

  function teamRun(client: Awaited<ReturnType<typeof connect>>, method: "start" | "wait" | "get" | "cancel", params: object) {
    return client.call<{ run: TeamRun }>(`team.runs.${method}`, params).then(({ run }) => run);
  }

  function plan(idempotencyKey: string, agentIds: string[], prefix: string) {
    return { idempotencyKey, goal: `Goal for ${prefix}`, assignments: agentIds.map((agentId, index) => ({ agentId, task: `${prefix} ${index}` })) };
  }

  it("advertises and accepts team operations only with opt-in and gateway authentication", async () => {
    const unavailable = await start(temporaryDirectory(), "http://127.0.0.1:1");
    const initial = await connect(unavailable.url);
    expect(initial.hello.features.methods).not.toContain("team.runs.start");
    await expect(initial.call("team.runs.list")).rejects.toMatchObject({ code: "UNSUPPORTED" });
    const absentToken = await start(temporaryDirectory(), "http://127.0.0.1:1", undefined, { ...enabled, HERMES_ADAPTER_TOKEN: "" });
    const anonymous = await connect(absentToken.url, "");
    await expect(anonymous.call("team.runs.list")).rejects.toMatchObject({ code: "UNSUPPORTED" });
    const secured = await start(temporaryDirectory(), "http://127.0.0.1:1", undefined, enabled);
    await expect(connect(secured.url, "wrong-token")).rejects.toMatchObject({ code: "unauthorized" });
    const authorized = await connect(secured.url);
    expect(authorized.hello.features.methods).toEqual(expect.arrayContaining([
      "team.runs.start", "team.runs.list", "team.runs.get", "team.runs.wait", "team.runs.cancel",
    ]));
    await expect(authorized.call("team.runs.list")).resolves.toEqual({ runs: [] });
  });

  it("runs assigned turns in parallel and keeps their real outputs and identities after reconnect or restart", async () => {
    const requests = new Map<string, ServerResponse>();
    let requestCount = 0;
    const upstream = await fixture((_req, res, body) => {
      requestCount++;
      const input = (body as CompletionRequest).messages.at(-1)!.content;
      expect(input).toContain("Goal for collaboration");
      requests.set(input.split("\n").at(-1)!, res);
    });
    const home = temporaryDirectory();
    const original = await start(home, upstream, undefined, enabled);
    const client = await connect(original.url);
    const agents = await Promise.all([createAgent(client, "Researcher"), createAgent(client, "Reviewer")]);
    const input = plan("shared-identity", agents, "collaboration");
    await expect(teamRun(client, "start", plan("invalid", [agents[0], agents[0]], "duplicate")))
      .rejects.toMatchObject({ code: "INVALID_REQUEST" });
    const first = await teamRun(client, "start", input);
    const second = await teamRun(client, "start", input);
    expect(second).toEqual(first);
    await expect(teamRun(client, "start", { ...input, goal: "Changed goal" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(send(client, selection(agents[0]), "chat-busy", "Parallel chat")).rejects.toMatchObject({ code: "BUSY" });
    await expect(teamRun(client, "start", { ...input, idempotencyKey: "another" })).rejects.toMatchObject({ code: "BUSY" });
    await vi.waitFor(() => expect([...requests.keys()].sort()).toEqual(["collaboration 0", "collaboration 1"]));
    await expect(teamRun(client, "wait", { runId: first.runId, timeoutMs: 20 })).resolves.toMatchObject({ status: "running" });
    const joined = teamRun(client, "wait", { runId: first.runId, timeoutMs: 1_000 });
    const successful = requests.get("collaboration 0")!;
    sse(successful);
    finish(successful, "Verified evidence");
    const failed = requests.get("collaboration 1")!;
    failed.writeHead(503).end();
    const result = await joined;
    expect(result).toMatchObject({ status: "partial", counts: { completed: 1, failed: 1 }, members: [
      { agentId: agents[0], status: "completed", response: "Verified evidence" },
      { agentId: agents[1], status: "failed", error: "Hermes API HTTP 503" },
    ] });
    await client.event("chat", { runId: result.members[0].runId, state: "final" });
    await client.event("chat", { runId: result.members[1].runId, state: "error" });
    await expect(client.call("chat.history", { sessionKey: selection(agents[0]) })).resolves.toMatchObject({
      messages: [{ role: "user" }, { role: "assistant", content: "Verified evidence" }],
    });
    await stopChild(original.child, "SIGKILL");
    const restarted = await start(home, upstream, undefined, enabled);
    const reconnected = await connect(restarted.url);
    await expect(teamRun(reconnected, "start", input)).resolves.toEqual(result);
    await expect(reconnected.call("team.runs.list")).resolves.toMatchObject({ runs: [{ runId: first.runId, status: "partial" }] });
    expect(requestCount).toBe(2);
  });

  it("aborts real upstream requests on cancellation and timeout, caps concurrency, and releases specialists", async () => {
    const closed: string[] = [];
    const requested: string[] = [];
    const upstream = await fixture((_req, res, body) => {
      const task = (body as CompletionRequest).messages.at(-1)!.content.split("\n").at(-1)!;
      requested.push(task);
      sse(res);
      if (task === "available") return finish(res, "Specialist released");
      res.on("close", () => closed.push(task));
    });
    const live = await start(temporaryDirectory(), upstream, undefined, { ...enabled, HERMES_ADAPTER_TEAM_TIMEOUT_MS: "1500" });
    const client = await connect(live.url);
    const agents = await Promise.all(Array.from({ length: 6 }, (_value, index) => createAgent(client, `Specialist ${index}`)));
    const manual = await teamRun(client, "start", plan("cancel", agents.slice(0, 2), "cancel"));
    const slow = await teamRun(client, "start", plan("slow", agents.slice(2, 4), "slow"));
    await expect(teamRun(client, "start", plan("limit", agents.slice(4), "limit"))).rejects.toMatchObject({ code: "BUSY" });
    await vi.waitFor(() => expect(requested).toHaveLength(4));
    await teamRun(client, "cancel", { runId: manual.runId });
    await expect(teamRun(client, "wait", { runId: manual.runId })).resolves.toMatchObject({ status: "cancelled" });
    await expect(teamRun(client, "wait", { runId: slow.runId, timeoutMs: 2_500 })).resolves.toMatchObject({ status: "timed_out" });
    await vi.waitFor(() => expect(closed.sort()).toEqual(["cancel 0", "cancel 1", "slow 0", "slow 1"]));
    await send(client, selection(agents[2]), "next-chat", "available");
    await client.event("chat", { runId: "next-chat", state: "final" });
  });

  it("reports interrupted members after SIGKILL and never submits the reserved work again", async () => {
    const requests: string[] = [];
    const upstream = await fixture((_req, res, body) => {
      const task = (body as CompletionRequest).messages.at(-1)!.content.split("\n").at(-1)!;
      requests.push(task);
      sse(res);
      if (task === "crash 0") finish(res, "Durable result");
    });
    const home = temporaryDirectory();
    const live = await start(home, upstream, undefined, enabled);
    const client = await connect(live.url);
    const input = plan("keep-identity", await Promise.all([createAgent(client, "Completed"), createAgent(client, "Pending")]), "crash");
    const { runId } = await teamRun(client, "start", input);
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    await vi.waitFor(async () => expect((await teamRun(client, "get", { runId })).members[0].status).toBe("completed"));
    await stopChild(live.child, "SIGKILL");
    const reconnected = await connect((await start(home, upstream, undefined, enabled)).url);
    const retried = await teamRun(reconnected, "start", input);
    expect(retried).toMatchObject({ runId, status: "interrupted", members: [
      { status: "completed", response: "Durable result" }, { status: "interrupted" },
    ] });
    expect(requests.sort()).toEqual(["crash 0", "crash 1"]);
  });

  it("lets the main orchestrator split work, wait and synthesize, and aborts child requests with their parent", async () => {
    function callAgent(res: ServerResponse, name: string, args: object) {
      data(res, { choices: [{ finish_reason: "tool_calls", delta: {
        tool_calls: [{ index: 0, id: "gateway-team-tool", function: { name, arguments: JSON.stringify(args) } }],
      } }] });
      return res.end("data: [DONE]\n\n");
    }
    const children = new Map<string, ServerResponse>();
    const closed: string[] = [];
    const toolResults: unknown[] = [];
    const upstream = await fixture((_req, res, body) => {
      const request = body as CompletionRequest & { tools?: Array<{ function: { name: string } }> };
      const last = request.messages.at(-1)!;
      sse(res);
      if (["complete", "stop"].includes(last.content)) {
        expect(request.tools?.some((tool) => tool.function.name === "delegate_team")).toBe(true);
        return callAgent(res, "delegate_team", plan("unused-provided-key", agents, last.content));
      }
      if (last.role === "tool") {
        toolResults.push(JSON.parse(last.content));
        return finish(res, "Together: A and B");
      }
      expect(request.tools).toBeUndefined();
      const task = last.content.split("\n").at(-1)!;
      children.set(task, res);
      res.on("close", () => closed.push(task));
    });
    const live = await start(temporaryDirectory(), upstream, undefined, enabled);
    const client = await connect(live.url);
    const agents = await Promise.all([createAgent(client, "One"), createAgent(client, "Two")]);
    await send(client, PRIMARY, "main-delegates", "complete");
    await vi.waitFor(() => expect(children.size).toBe(2));
    finish(children.get("complete 0")!, "A");
    expect(toolResults).toEqual([]);
    finish(children.get("complete 1")!, "B");
    await expect(client.event("chat", { runId: "main-delegates", state: "final" })).resolves.toMatchObject({ message: { content: "Together: A and B" } });
    expect(toolResults).toMatchObject([{ ok: true, status: "completed", members: [{ response: "A" }, { response: "B" }] }]);
    await send(client, PRIMARY, "main-aborts", "stop");
    await vi.waitFor(() => expect(children.size).toBe(4));
    await client.call("chat.abort", { runId: "main-aborts" });
    await client.event("chat", { runId: "main-aborts", state: "aborted" });
    await vi.waitFor(() => expect(closed.sort()).toEqual(["complete 0", "complete 1", "stop 0", "stop 1"]));
    await expect(client.call("team.runs.list")).resolves.toMatchObject({ runs: [{ status: "cancelled" }, { status: "completed" }] });
    expect(toolResults).toHaveLength(1);
  });
});
