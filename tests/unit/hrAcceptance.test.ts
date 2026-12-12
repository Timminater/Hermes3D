// @vitest-environment node

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { isHrSnapshot, type HrAction, type HrSnapshot } from "@/features/office/hr/hrTypes";

const ADAPTER = resolve("server/hermes-gateway-adapter.js");
const TOKEN = "local-hr-test-token";
const MODEL = "local/fixture:latest";
const COACHING_MODEL = "local/fixture:next";
const MANAGER = "hr-manager";
const COMPLETIONS = "/v1/chat/completions";
const cleanups: Array<() => void | Promise<void>> = [];

const sessionKey = (agentId: string) => `agent:${agentId}:main`;

type ModelCall = {
  model: string;
  stream: boolean;
  tools?: Array<{ function: { name: string; parameters?: Record<string, unknown> } }>;
  messages: Array<{ role: string; content: string }>;
};

type Frame = {
  id?: string;
  ok?: boolean;
  error?: { code: string; message: string };
  event?: string;
  payload?: Record<string, unknown>;
};

function temporaryHome() {
  const home = mkdtempSync(join(tmpdir(), "hermes3d-hr-test-"));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

async function stopChild(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, "exit");
  child.kill("SIGTERM");
  await exit;
}

async function startAdapter(home: string, upstreamUrl: string, config: Record<string, string> = {}) {
  const child = spawn(process.execPath, [ADAPTER], {
    cwd: home,
    env: {
      HOME: home,
      NODE_ENV: "test",
      HERMES_API_URL: upstreamUrl,
      HERMES_API_KEY: "",
      HERMES_ADAPTER_STATE_DIR: join(home, "standalone"),
      HERMES_ADAPTER_HOST: "127.0.0.1",
      HERMES_ADAPTER_PORT: "0",
      HERMES_ADAPTER_TOKEN: TOKEN,
      HERMES_ADAPTER_HR: "1",
      HERMES_ADAPTER_HR_MODELS: COACHING_MODEL,
      HERMES_ADAPTER_TEAM_RUNS: "0",
      HERMES_MODEL: MODEL,
      ...config,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  cleanups.push(() => stopChild(child));
  let output = "";
  const url = await new Promise<string>((resolveUrl, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Adapter never became ready. ${output}`)), 4_000);
    function receive(chunk: Buffer) {
      output += String(chunk);
      const address = output.match(/Listening on (ws:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (!address) return;
      clearTimeout(timeout);
      resolveUrl(address);
    }
    child.stdout.on("data", receive);
    child.stderr.on("data", receive);
    child.once("error", (error) => { clearTimeout(timeout); reject(error); });
    child.once("close", () => { clearTimeout(timeout); reject(new Error(`Adapter exited. ${output}`)); });
  });
  return { url, stop: () => stopChild(child) };
}

async function connect(url: string, token = TOKEN) {
  const socket = new WebSocket(url);
  const frames: Frame[] = [];
  const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const closed = once(socket, "close");
  const close = async () => { socket.terminate(); await closed; };
  cleanups.push(close);
  socket.on("message", (data) => {
    const frame = JSON.parse(String(data)) as Frame;
    frames.push(frame);
    if (!frame.id) return;
    const request = pending.get(frame.id);
    if (!request) return;
    pending.delete(frame.id);
    if (frame.ok) request.resolve(frame.payload);
    else request.reject(Object.assign(new Error(frame.error?.message), { code: frame.error?.code }));
  });
  socket.on("close", () => {
    for (const request of pending.values()) request.reject(new Error("Adapter connection closed."));
    pending.clear();
  });
  await once(socket, "open");
  let nextId = 0;
  function call<T>(method: string, params = {}) {
    const id = `req-${++nextId}`;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      socket.send(JSON.stringify({ type: "req", id, method, params }));
    });
  }
  const hello = await call<{ hrConnectionScope?: string; features: { methods: string[] } }>("connect", { auth: { token } });
  const event = (name: string, expected: object) => vi.waitFor(() => {
    const matched = frames.find((entry) => entry.event === name && Object.entries(expected)
      .every(([key, value]) => Object.is(value, entry.payload?.[key])));
    expect(matched).toBeDefined();
    return matched!.payload!;
  }, { interval: 10, timeout: 2_500 });
  return { call, hello, event, close };
}

type Client = Awaited<ReturnType<typeof connect>>;

async function fixture(respond: (res: ServerResponse, request: ModelCall) => void = (res) => finish(res, "Fixture response")) {
  const paths: string[] = [];
  const requests: ModelCall[] = [];
  const server = createServer(async (req, res) => {
    const route = `${req.method} ${req.url}`;
    paths.push(route);
    if (route === "GET /v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [MODEL, COACHING_MODEL].map((id) => ({ id })) }));
      return;
    }
    if (route !== `POST ${COMPLETIONS}`) { res.writeHead(404).end(); return; }
    try {
      let body = "";
      for await (const chunk of req) body += String(chunk);
      const request = JSON.parse(body) as ModelCall;
      requests.push(request);
      respond(res, request);
    } catch (error) {
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end(String(error));
    }
  });
  const ready = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await ready;
  cleanups.push(async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP server.");
  return { url: `http://127.0.0.1:${address.port}`, requests, paths };
}

function sse(res: ServerResponse, choice: object) {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
  res.end(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
}

function finish(res: ServerResponse, content: string, stream = true) {
  if (stream) sse(res, { delta: { content }, finish_reason: "stop" });
  else res.writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }));
}

function tool(res: ServerResponse, name: string, args: object) {
  sse(res, { finish_reason: "tool_calls", delta: {
    tool_calls: [{ index: 0, id: "local-hr-tool", function: { name, arguments: JSON.stringify(args) } }],
  } });
}

function status(client: Client) {
  return client.call<HrSnapshot>("hr.status");
}

function action(client: Client, snapshot: HrSnapshot, idempotencyKey: string, input: HrAction,
  connectionScope = client.hello.hrConnectionScope) {
  return client.call<HrSnapshot>("hr.action", { ...input, revision: snapshot.revision, idempotencyKey, connectionScope });
}

function send(client: Client, agentId: string, idempotencyKey: string, message: string) {
  return client.call("chat.send", { sessionKey: sessionKey(agentId), idempotencyKey, message });
}

async function createAgent(client: Client, name: string) {
  return (await client.call<{ agentId: string }>("agents.create", { name })).agentId;
}

function agentFile(client: Client, agentId: string, name: string) {
  return client.call<{ file: { content?: string; missing?: boolean } }>("agents.files.get", { agentId, name });
}

function writeAgentFile(client: Client, agentId: string, name: string, content: string) {
  return client.call("agents.files.set", { agentId, name, content });
}

async function seedExistingAgent(home: string, upstreamUrl: string, name: string, file: string, content: string) {
  const adapter = await startAdapter(home, upstreamUrl, { HERMES_ADAPTER_HR: "0" });
  const client = await connect(adapter.url);
  const agentId = await createAgent(client, name);
  await writeAgentFile(client, agentId, file, content);
  await client.close();
  await adapter.stop();
  return agentId;
}

function history(client: Client, agentId: string) {
  return client.call<{ messages: Array<{ role: string; content: string }> }>("chat.history", { sessionKey: sessionKey(agentId) });
}

const localModelPaths = ["GET /v1/models", `POST ${COMPLETIONS}`];
const HR_REQUEST_TOOL = "request_hr_staffing";
const STAFFING = { role: "Proofreader", department: "Editorial", project: "Handbook",
  task: "Return the exact synthetic phrase pine needle.", skills: [], temporary: false, cost: 2 };

const toolNames = (request: ModelCall) => (request.tools ?? []).map((entry) => entry.function.name);

function employee(snapshot: HrSnapshot, agentId: string) {
  const item = snapshot.employees.find((entry) => entry.agentId === agentId);
  expect(item).toBeDefined();
  return item!;
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("standalone adapter HR workflows", () => {
  it("binds lead staffing requests to the actual profile and requires operator approval within both budgets", async () => {
    const guidance = "Use the Editorial proofreading checklist when reviewing text.";
    const leadTask = "Proofread the synthetic headline.";
    const leadArgs = {
      role: "Proofreader", project: STAFFING.project, task: leadTask,
      skills: ["quality-check", "source-review"], temporary: true, cost: 2,
    };
    let withheld: ServerResponse | undefined;
    const upstream = await fixture((res, request) => {
      const last = request.messages.at(-1)!;
      if (last.content === leadTask) return finish(res, "Proofreading complete.");
      if (last.role === "tool") {
        const retry = request.messages.filter((message) => message.role === "user").at(-1)?.content === "Request an Editorial proofreader."
          && request.messages.filter((message) => message.role === "tool").length === 1;
        if (retry) {
          return tool(res, HR_REQUEST_TOOL, { ...leadArgs, role: " proofreader ", department: " EDITORIAL ",
            project: " handbook ", task: ` ${leadTask}\n`, skills: ["source-review", "quality-check", "source-review"], dueAt: null });
        }
        return finish(res, "Staffing response received.");
      }
      if (last.content === "Wait before requesting staffing.") {
        withheld = res;
        return;
      }
      if (last.content === "Request from Finance.") {
        return tool(res, HR_REQUEST_TOOL, { ...leadArgs, department: "Finance" });
      }
      if (last.content === "Request on an unknown project.") {
        return tool(res, HR_REQUEST_TOOL, { ...leadArgs, project: "Unknown project" });
      }
      return tool(res, HR_REQUEST_TOOL, { ...leadArgs, requestedByLeadId: "hr-manager", type: "approve" });
    });
    const home = temporaryHome();
    const seed = await startAdapter(home, upstream.url, { HERMES_ADAPTER_HR: "0" });
    const previous = await connect(seed.url);
    const leadId = await createAgent(previous, "Editorial lead");
    const otherId = await createAgent(previous, "Finance lead");
    await previous.close();
    await seed.stop();
    const adapter = await startAdapter(home, upstream.url);
    const client = await connect(adapter.url);
    const initial = await status(client);
    expect(initial.departmentStaffing).toBe(true);
    const editorial = { department: "Editorial", leadAgentId: leadId, maxStaff: 1, budget: 2, onboardingGuidance: guidance };
    const finance = { department: "Finance", maxStaff: 1, budget: 2, leadAgentId: null };
    const policy = { ...initial.policy, autoHire: true, departments: [editorial, finance],
      projects: [{ project: leadArgs.project, budget: 1 }] };
    await expect(action(client, initial, "grant-two-departments", {
      type: "policy", policy: { ...policy, departments: [editorial, { ...finance, leadAgentId: leadId }] },
    })).rejects.toThrow("A department lead can request staff for only one department.");
    await action(client, initial, "configure-editorial-lead", { type: "policy", policy });
    await send(client, otherId, "unauthorized-lead", "Request as a Finance lead.");
    await client.event("chat", { runId: "unauthorized-lead", state: "error" });
    expect(toolNames(upstream.requests.at(-1)!)).toEqual([]);
    expect((await status(client)).requests).toEqual([]);

    await send(client, leadId, "wrong-department", "Request from Finance.");
    await client.event("chat", { runId: "wrong-department", state: "final" });
    expect(upstream.requests.at(-1)?.messages.at(-1)?.content).toContain("only for their own department");
    await send(client, leadId, "unknown-project", "Request on an unknown project.");
    await client.event("chat", { runId: "unknown-project", state: "final" });
    expect(upstream.requests.at(-1)?.messages.at(-1)?.content).toContain("Select a project with an HR staffing budget.");
    expect((await status(client)).requests).toEqual([]);

    await send(client, leadId, "authorized-lead", "Request an Editorial proofreader.");
    await client.event("chat", { runId: "authorized-lead", state: "final" });
    const pending = await status(client);
    const completion = upstream.requests.at(-1)!;
    expect(toolNames(completion)).toEqual([HR_REQUEST_TOOL]);
    expect(completion.messages[0]?.content).toContain("your assigned department, Editorial");
    expect(completion.tools?.[0].function.parameters?.properties).toMatchObject({
      skills: { items: { enum: expect.arrayContaining(["quality-check", "source-review"]) } },
      temporary: { type: "boolean" },
    });
    expect(pending.requests).toEqual([expect.objectContaining({ ...leadArgs, department: "Editorial",
      requestedByLeadId: leadId, status: "pending", agentId: null })]);
    expect(pending.employees).toHaveLength(initial.employees.length);
    const toolResults = completion.messages.filter((message) => message.role === "tool").map((message) => JSON.parse(message.content));
    expect(toolResults).toEqual([
      expect.objectContaining({ requestId: pending.requests[0].id, status: "pending" }),
      expect.objectContaining({ requestId: pending.requests[0].id, status: "pending" }),
    ]);
    expect(upstream.requests.some((request) => request.messages.at(-1)?.content === leadTask)).toBe(false);
    const approve = { type: "approve", requestId: pending.requests[0].id } as const;
    await expect(action(client, pending, "insufficient-project-budget", approve)).rejects.toThrow("Project staffing budget would be exceeded.");
    const funded = await action(client, pending, "fund-project", {
      type: "policy", policy: { ...pending.policy, projects: [{ project: leadArgs.project, budget: 2 }] },
    });
    await action(client, funded, "approve-lead-request", approve);
    await vi.waitFor(async () => expect((await status(client)).requests[0].status).toBe("completed"));
    expect(upstream.requests.at(-1)?.messages[0]?.content).toContain(guidance);
    expect(toolNames(upstream.requests.at(-1)!)).toEqual([]);

    await send(client, leadId, "leave-department", "Wait before requesting staffing.");
    await vi.waitFor(() => expect(withheld).toBeDefined());
    const beforeScopeChange = await status(client);
    await action(client, beforeScopeChange, "change-lead-department", {
      type: "policy", policy: { ...beforeScopeChange.policy,
        departments: [{ ...editorial, leadAgentId: null }, { ...finance, leadAgentId: leadId }] },
    });
    tool(withheld!, HR_REQUEST_TOOL, leadArgs);
    await client.event("chat", { runId: "leave-department", state: "final" });
    const revoked = await status(client);
    expect(revoked.policy.departments[0].leadAgentId).toBeUndefined();
    expect(revoked.policy.departments[1].leadAgentId).toBe(leadId);
    expect(revoked.requests).toHaveLength(1);
    expect(upstream.requests.at(-1)?.messages.at(-1)?.content).toContain("HR staffing authorization changed during this turn.");
    const reauthorized = await action(client, revoked, "restore-lead-grant", {
      type: "policy", policy: { ...revoked.policy, departments: [editorial, finance] },
    });
    const moved = await action(client, reauthorized, "move-lead", { type: "reassign", agentId: leadId, role: "Lead", department: "Finance" });
    expect(moved.policy.departments[0].leadAgentId).toBeUndefined();
  });

  it("requires opt-in and a matching gateway token before advertising HR", async () => {
    const upstream = await fixture();
    const home = temporaryHome();
    const uncredentialed = await startAdapter(home, upstream.url, { HERMES_ADAPTER_TOKEN: "" });
    const disabled = await connect(uncredentialed.url, "");
    expect(disabled.hello.hrConnectionScope).toBeUndefined();
    expect(disabled.hello.features.methods).not.toContain("hr.status");
    expect(disabled.hello.features.methods).not.toContain("hr.action");
    await expect(status(disabled)).rejects.toThrow();
    await expect(disabled.call("agents.list")).resolves.toMatchObject({ agents: [{ id: "hermes" }] });
    await disabled.close();
    await uncredentialed.stop();

    const secured = await startAdapter(home, upstream.url);
    await expect(connect(secured.url, "wrong-token")).rejects.toMatchObject({ code: "unauthorized" });
    const client = await connect(secured.url);
    expect(client.hello.hrConnectionScope).toEqual(expect.any(String));
    expect(client.hello.hrConnectionScope).not.toBe("");
    expect(client.hello.features.methods).toEqual(expect.arrayContaining(["hr.status", "hr.action"]));
    const office = await status(client);
    expect(isHrSnapshot(office)).toBe(true);
    expect(office.policy.autoHire).toBe(false);
    expect(office.policy.autoCoach).toBe(false);
    await expect(client.call("agents.create", { name: "Bypass Attempt" })).rejects.toMatchObject({ code: "UNSUPPORTED" });
    for (const id of ["hermes", MANAGER]) expect(employee(office, id).protected).toBe(true);
    expect(upstream.paths).toEqual([]);
  }, 10_000);

  it("runs an approved staffing request once across restart and reuses the specialist within staffing limits", async () => {
    const followUpTask = "Proofread the synthetic second page.";
    const upstream = await fixture((res, request) => {
      const last = request.messages.at(-1)!;
      if (last.content === "Request a local proofreader.") {
        return tool(res, HR_REQUEST_TOOL, { ...STAFFING, autoHire: true, connectionScope: "forged-office" });
      }
      if (last.role === "tool") return finish(res, "Submitted the staffing request.");
      if (last.content === STAFFING.task) return finish(res, "pine needle");
      if (last.content === followUpTask) return finish(res, "Checked the second page.");
      res.writeHead(400).end("Unexpected test input.");
    });
    const home = temporaryHome();
    const adapter = await startAdapter(home, upstream.url);
    const client = await connect(adapter.url);
    const original = await status(client);
    const initial = await action(client, original, "staffing-caps", {
      type: "policy", policy: { ...original.policy, departments: [{ department: STAFFING.department, maxStaff: 1, budget: 2 }],
        projects: [{ project: STAFFING.project, budget: 2 }] },
    });
    await send(client, MANAGER, "manager-requests-staff", "Request a local proofreader.");
    await client.event("chat", { runId: "manager-requests-staff", state: "final" });
    const pending = await status(client);
    expect(pending.requests).toHaveLength(1);
    const [{ id: requestId }] = pending.requests;
    expect(pending.requests[0]).toMatchObject({ ...STAFFING, status: "pending", agentId: null });
    expect(pending.employees.map(({ agentId }) => agentId)).toEqual(initial.employees.map(({ agentId }) => agentId));
    expect(upstream.requests).toHaveLength(2);
    expect(toolNames(upstream.requests[0])).toContain(HR_REQUEST_TOOL);
    for (const disabledTool of ["spawn_agent", "dismiss_agent", "configure_agent"]) {
      expect(toolNames(upstream.requests[0])).not.toContain(disabledTool);
    }
    expect(upstream.requests[1].messages.at(-1)).toMatchObject({ role: "tool", content: expect.stringContaining(requestId) });

    const approve = { type: "approve", requestId } as const;
    await expect(action(client, initial, "approve-stale", approve)).rejects.toThrow();
    await expect(action(client, pending, "approve-wrong-scope", approve, "stale-office")).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(client.call("hr.action", { ...approve, revision: pending.revision, idempotencyKey: "approve-no-scope" }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(upstream.requests).toHaveLength(2);
    await action(client, pending, "approve-staffing", approve);
    const completed = await vi.waitFor(async () => {
      const result = await status(client);
      expect(result.requests[0]).toMatchObject({ id: requestId, status: "completed", agentId: expect.any(String) });
      return result;
    }, { interval: 15, timeout: 2_500 });
    const hiredId = completed.requests[0].agentId!;
    expect(employee(completed, hiredId)).toMatchObject({ role: STAFFING.role, completed: 1, failed: 0 });
    expect(upstream.requests).toHaveLength(3);
    expect(toolNames(upstream.requests[2])).toEqual([]);
    expect(upstream.requests[2].messages.at(-1)).toMatchObject({ role: "user", content: STAFFING.task });
    const assignment = await client.event("chat", { sessionKey: sessionKey(hiredId), state: "final" });
    expect(assignment.runId).toEqual(expect.any(String));
    await expect(client.call("agent.wait", { runId: assignment.runId })).resolves.toMatchObject({ status: "ok" });
    await expect(history(client, hiredId)).resolves.toMatchObject({ messages: [
      { role: "user", content: STAFFING.task }, { role: "assistant", content: "pine needle" },
    ] });
    await client.close();
    await adapter.stop();

    const restarted = await startAdapter(home, upstream.url);
    const reconnected = await connect(restarted.url);
    await action(reconnected, pending, "approve-staffing", approve);
    const persisted = await status(reconnected);
    expect(persisted.requests).toHaveLength(1);
    expect(persisted.requests[0]).toMatchObject({ id: requestId, status: "completed", agentId: hiredId });
    expect(persisted.employees).toHaveLength(initial.employees.length + 1);
    expect(employee(persisted, hiredId)).toMatchObject({ completed: 1, failed: 0 });
    await expect(reconnected.call("agent.wait", { runId: assignment.runId })).resolves.toMatchObject({ status: "ok" });
    expect(upstream.requests).toHaveLength(3);

    const moreStaff = await action(reconnected, persisted, "over-limit-request", {
      type: "request", ...STAFFING, role: "Indexer", task: "This unrelated vacancy exceeds the department limit.",
    });
    const extra = moreStaff.requests.find(({ role }) => role === "Indexer");
    expect(extra).toMatchObject({ status: "pending", agentId: null });
    await expect(action(reconnected, moreStaff, "over-limit-approval", { type: "approve", requestId: extra!.id }))
      .rejects.toThrow(/headcount/i);
    expect(upstream.requests).toHaveLength(3);

    await action(reconnected, await status(reconnected), "reuse-specialist", { type: "request", ...STAFFING, task: followUpTask });
    const reused = await vi.waitFor(async () => {
      const result = await status(reconnected);
      expect(result.requests.find(({ task }) => task === followUpTask)).toMatchObject({ status: "completed", agentId: hiredId });
      return result;
    }, { interval: 15, timeout: 2_500 });
    expect(reused.employees).toHaveLength(persisted.employees.length);
    expect(employee(reused, hiredId).completed).toBe(2);
    expect(upstream.requests).toHaveLength(4);
    expect(upstream.paths.every((route) => localModelPaths.includes(route))).toBe(true);
  }, 12_000);

  it("tests coaching in isolation, applies only a passing candidate, and rolls it back after restart", async () => {
    const instructions = "Reply with the exact synthetic phrase silver birch.";
    const priorMessage = "Keep prior conversations out of the training test.";
    const failsToImprove = "Grade a comparison that already passes.";
    const improves = "Grade a comparison that needs coaching.";
    const upstream = await fixture((res, request) => {
      const last = request.messages.at(-1)!;
      if (last.content === failsToImprove) return finish(res, "silver birch", request.stream);
      if (last.content === improves) {
        return finish(res, request.model === COACHING_MODEL ? "silver birch" : "plain response", request.stream);
      }
      finish(res, "Fixture response", request.stream);
    });
    const home = temporaryHome();
    const originalPrompt = "Preserve the author’s voice.";
    const agentId = await seedExistingAgent(home, upstream.url, "Copy Editor", "SOUL.md", originalPrompt);
    const adapter = await startAdapter(home, upstream.url);
    const client = await connect(adapter.url);
    await send(client, agentId, "prior-conversation", priorMessage);
    await client.event("chat", { runId: "prior-conversation", state: "final" });
    const previousHistory = await history(client, agentId);
    const original = await status(client);
    expect(original.models).toEqual(expect.arrayContaining([MODEL, COACHING_MODEL]));
    expect(original.skills).toContain("quality-check");
    expect(employee(original, agentId)).toMatchObject({ model: MODEL, completed: 1 });
    const training = { type: "train", agentId, instructions, skill: "quality-check", model: COACHING_MODEL,
      task: failsToImprove, expected: "silver birch" } as const;
    await expect(action(client, original, "unapproved-model", { ...training, model: "not-on-allowlist" })).rejects.toThrow();
    await expect(action(client, original, "unapproved-skill", { ...training, skill: "not-a-real-skill" })).rejects.toThrow();
    expect(upstream.requests).toHaveLength(1);

    const failed = await action(client, await status(client), "no-improvement", training);
    expect(employee(failed, agentId)).toMatchObject({ model: MODEL, completed: 1, canRollback: false,
      training: { before: "silver birch", after: "silver birch", passed: false, applied: false } });
    await expect(action(client, failed, "apply-failed", { type: "apply", agentId })).rejects.toThrow();

    const trained = await action(client, failed, "successful-training", { ...training, task: improves });
    expect(employee(trained, agentId)).toMatchObject({ model: MODEL, completed: 1, canRollback: false,
      training: { before: "plain response", after: "silver birch", passed: true, applied: false } });
    expect(await history(client, agentId)).toEqual(previousHistory);
    const coachingCalls = upstream.requests.slice(1);
    expect(coachingCalls.map(({ model }) => model)).toEqual([MODEL, COACHING_MODEL, MODEL, COACHING_MODEL]);
    expect(coachingCalls.map(({ messages }) => messages.at(-1)?.content)).toEqual([
      failsToImprove, failsToImprove, improves, improves,
    ]);
    for (const [index, call] of coachingCalls.entries()) {
      expect(toolNames(call)).toEqual([]);
      expect(call.messages.map(({ role }) => role)).toEqual(["system", "user"]);
      expect(call.messages[0].content).toContain(originalPrompt);
      if (index % 2 === 0) expect(call.messages[0].content).not.toContain(instructions);
      else expect(call.messages[0].content).toContain(instructions);
    }

    const applied = await action(client, trained, "apply-training", { type: "apply", agentId });
    expect(employee(applied, agentId)).toMatchObject({ model: COACHING_MODEL, skills: ["quality-check"], canRollback: true,
      training: { passed: true, applied: true } });
    await send(client, agentId, "trained-conversation", "Exercise the coached agent.");
    await client.event("chat", { runId: "trained-conversation", state: "final" });
    expect(upstream.requests.at(-1)).toMatchObject({ model: COACHING_MODEL,
      messages: expect.arrayContaining([expect.objectContaining({ role: "system", content: expect.stringContaining(instructions) })]) });
    await client.close();
    await adapter.stop();

    const restarted = await startAdapter(home, upstream.url);
    const reconnected = await connect(restarted.url);
    const restored = await action(reconnected, await status(reconnected), "rollback-training", { type: "rollback", agentId });
    expect(employee(restored, agentId)).toMatchObject({ model: MODEL, skills: [], canRollback: false, completed: 2,
      training: { applied: false } });
    await expect(agentFile(reconnected, agentId, "SOUL.md")).resolves.toEqual({ file: { content: originalPrompt } });
    await send(reconnected, agentId, "restored-conversation", "Exercise the rolled back agent.");
    await reconnected.event("chat", { runId: "restored-conversation", state: "final" });
    const last = upstream.requests.at(-1)!;
    expect(last.model).toBe(MODEL);
    expect(last.messages[0].content).toContain(originalPrompt);
    expect(last.messages[0].content).not.toContain(instructions);
    expect(upstream.requests).toHaveLength(7);
    expect(upstream.paths.every((route) => localModelPaths.includes(route))).toBe(true);
  }, 12_000);

  it("preserves archival across restart, protects busy and core agents, and requires a handover before dismissal", async () => {
    let releaseWork: (() => void) | undefined;
    const upstream = await fixture((res, request) => {
      if (request.messages.at(-1)?.content === "Wait for the operator.") {
        releaseWork = () => finish(res, "Released.");
        return;
      }
      finish(res, "Synthetic lifecycle response.");
    });
    const home = temporaryHome();
    const memory = "Keep this knowledge through an archive.";
    const agentId = await seedExistingAgent(home, upstream.url, "Lifecycle Agent", "MEMORY.md", memory);
    const recipientMemory = "Retain the recipient's existing knowledge.";
    const recipientId = await seedExistingAgent(home, upstream.url, "Handover Recipient", "MEMORY.md", recipientMemory);
    const adapter = await startAdapter(home, upstream.url);
    const client = await connect(adapter.url);
    const original = await status(client);
    for (const [index, protectedId] of ["hermes", MANAGER].entries()) {
      await expect(action(client, original, `protected-${index}`, { type: "archive", agentId: protectedId })).rejects.toThrow();
      await expect(client.call("agents.delete", { agentId: protectedId })).rejects.toThrow();
    }
    await expect(client.call("agents.delete", { agentId })).rejects.toThrow();
    await expect(action(client, original, "delete-active", { type: "delete", agentId, confirm: agentId })).rejects.toThrow();

    await send(client, agentId, "busy-lifecycle-run", "Wait for the operator.");
    await vi.waitFor(() => expect(releaseWork).toBeTypeOf("function"));
    const busy = await status(client);
    expect(employee(busy, agentId).busy).toBe(true);
    await expect(action(client, busy, "archive-busy", { type: "archive", agentId })).rejects.toThrow();
    releaseWork!();
    await client.event("chat", { runId: "busy-lifecycle-run", state: "final" });
    const idle = await status(client);
    const standby = await action(client, idle, "place-on-standby", { type: "standby", agentId });
    expect(employee(standby, agentId)).toMatchObject({ status: "standby", busy: false });
    await expect(send(client, agentId, "standby-work", "Standby agents cannot run this.")).rejects.toThrow();
    const archived = await action(client, standby, "archive-idle", { type: "archive", agentId });
    expect(employee(archived, agentId).status).toBe("archived");
    await expect(send(client, agentId, "archived-work", "Archived agents cannot run this.")).rejects.toThrow();
    expect(upstream.requests).toHaveLength(1);
    await client.close();
    await adapter.stop();

    const disabled = await startAdapter(home, upstream.url, { HERMES_ADAPTER_HR: "0" });
    const noHr = await connect(disabled.url);
    expect(noHr.hello.features.methods).not.toContain("hr.action");
    await expect(send(noHr, agentId, "disabled-archive-work", "Disabling HR cannot revive an archive.")).rejects.toThrow();
    expect(upstream.requests).toHaveLength(1);
    await noHr.close();
    await disabled.stop();

    const restarted = await startAdapter(home, upstream.url);
    const reconnected = await connect(restarted.url);
    const persisted = await status(reconnected);
    expect(employee(persisted, agentId)).toMatchObject({ status: "archived", completed: 1 });
    await expect(action(reconnected, persisted, "delete-unconfirmed", { type: "delete", agentId, confirm: "wrong" })).rejects.toThrow();
    const restored = await action(reconnected, persisted, "restore-archive", { type: "restore", agentId });
    expect(employee(restored, agentId).status).toBe("active");
    await expect(agentFile(reconnected, agentId, "MEMORY.md")).resolves.toEqual({ file: { content: memory } });
    await expect(history(reconnected, agentId)).resolves.toMatchObject({ messages: [
      { role: "user", content: "Wait for the operator." }, { role: "assistant", content: "Released." },
    ] });
    await send(reconnected, agentId, "restored-work", "The restored agent may work.");
    await reconnected.event("chat", { runId: "restored-work", state: "final" });
    expect(upstream.requests).toHaveLength(2);
    expect(toolNames(upstream.requests.at(-1)!)).not.toContain(HR_REQUEST_TOOL);

    const archivedAgain = await action(reconnected, await status(reconnected), "archive-after-restore", { type: "archive", agentId });
    const dismiss = { type: "delete", agentId, confirm: agentId } as const;
    await expect(action(reconnected, archivedAgain, "delete-no-handover", dismiss)).rejects.toThrow(/hand over/i);
    const notes = "The archive test established that the specialist could resume work.";
    await expect(action(reconnected, archivedAgain, "handover-protected", {
      type: "transfer", agentId, targetId: "hermes", notes,
    })).rejects.toThrow(/protected/i);
    const transferred = await action(reconnected, archivedAgain, "handover-knowledge", {
      type: "transfer", agentId, targetId: recipientId, notes,
    });
    const recipient = await agentFile(reconnected, recipientId, "MEMORY.md");
    expect(recipient.file.content).toContain(recipientMemory);
    expect(recipient.file.content).toContain(memory);
    expect(recipient.file.content).toContain(notes);
    const dismissed = await action(reconnected, transferred, "confirm-dismissal", dismiss);
    expect(dismissed.employees.some((entry) => entry.agentId === agentId)).toBe(false);
    expect(dismissed.dismissedAgentIds).toContain(agentId);
    await expect(history(reconnected, agentId)).rejects.toThrow();
    expect(upstream.requests).toHaveLength(2);
    expect(upstream.paths.every((route) => localModelPaths.includes(route))).toBe(true);
  }, 15_000);
});
