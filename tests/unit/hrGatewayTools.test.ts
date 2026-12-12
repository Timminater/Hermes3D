// @vitest-environment node

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { WebSocket } from "ws";

type Message = { role: string; content: string };
type Completion = { messages: Message[]; tools?: Array<{ function: { name: string } }> };
type Frame = {
  id?: string;
  ok?: boolean;
  payload?: unknown;
  error?: { code: string; message: string };
};

function toolCalls(specs: Array<[string, object]>) {
  return specs.map(([name, args], index) => ({
    id: `tool-${index}`, type: "function", function: { name, arguments: JSON.stringify(args) },
  }));
}

it("blocks hallucinated legacy mutations and only gives the HR manager a staffing overview", async () => {
  const requests: Completion[] = [];
  const server = createServer(async (req, res) => {
    const body: Buffer[] = [];
    for await (const chunk of req) body.push(chunk);
    const request = JSON.parse(Buffer.concat(body).toString("utf8")) as Completion;
    requests.push(request);
    const first = request.messages.at(-1)?.role === "user";
    const manager = request.messages.some((message) => message.content === "Prepare the staffing overview.");
    const specs: Array<[string, object]> = manager
      ? [["hr_staffing_overview", {}]]
      : [
        ["spawn_agent", { name: "Rogue", role: "Rogue" }],
        ["configure_agent", { agent_id: "hr-manager", name: "Replaced" }],
        ["dismiss_agent", { agent_id: "hr-manager" }],
        ["hr_staffing_overview", {}],
      ];
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({
      choices: [{
        finish_reason: first ? "tool_calls" : "stop",
        message: first ? { content: null, tool_calls: toolCalls(specs) } : { content: "Processing complete." },
      }],
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const upstream = server.address();
  if (!upstream || typeof upstream === "string") throw new Error("Missing test HTTP address.");
  const directory = await mkdtemp(path.join(tmpdir(), "hermes3d-hr-tools-"));
  const token = "hr-tools-fixture-token";
  const child = spawn(process.execPath, [path.resolve("server/hermes-gateway-adapter.js")], {
    cwd: directory,
    env: {
      ...process.env,
      HOME: directory,
      HERMES_API_URL: `http://127.0.0.1:${upstream.port}`,
      HERMES_API_KEY: "",
      HERMES_ADAPTER_STATE_DIR: directory,
      HERMES_ADAPTER_HOST: "127.0.0.1",
      HERMES_ADAPTER_PORT: "0",
      HERMES_ADAPTER_TOKEN: token,
      HERMES_ADAPTER_HR: "1",
      HERMES_ADAPTER_TEAM_RUNS: "0",
    },
  });
  let socket: WebSocket | undefined;
  try {
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    const url = await vi.waitFor(() => {
      const address = output.match(/Listening on (ws:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (!address) throw new Error(output || "Waiting for the local gateway.");
      return address;
    }, { timeout: 2_500 });
    const client = socket = new WebSocket(url);
    await once(client, "open");
    let nextId = 0;
    function call<T>(method: string, params = {}) {
      const id = String(++nextId);
      return new Promise<T>((resolve, reject) => {
        function receive(raw: Buffer) {
          const frame = JSON.parse(raw.toString()) as Frame;
          if (frame.id !== id) return;
          client.off("message", receive);
          if (frame.ok) resolve(frame.payload as T);
          else reject(new Error(frame.error?.message));
        }
        client.on("message", receive);
        client.send(JSON.stringify({ type: "req", id, method, params }));
      });
    }

    await call("connect", { auth: { token } });
    await call("chat.send", { message: "Show staffing access restrictions.", idempotencyKey: "primary-run" });
    await expect(call("agent.wait", { runId: "primary-run" })).resolves.toEqual({ status: "ok" });
    expect(requests[0].tools?.map((tool) => tool.function.name)).toContain("request_hr_staffing");
    expect(requests[0].tools?.map((tool) => tool.function.name)).not.toContain("spawn_agent");
    const denied = requests[1].messages.filter((message) => message.role === "tool");
    expect(denied).toHaveLength(4);
    for (const result of denied) expect(JSON.parse(result.content)).toMatchObject({ ok: false });

    await call("chat.send", {
      sessionKey: "agent:hr-manager:main", message: "Prepare the staffing overview.", idempotencyKey: "manager-run",
    });
    await expect(call("agent.wait", { runId: "manager-run" })).resolves.toEqual({ status: "ok" });
    expect(requests[2].tools?.map((tool) => tool.function.name)).toEqual(["hr_staffing_overview", "request_hr_staffing"]);
    const result = JSON.parse(requests[3].messages.at(-1)!.content);
    expect(result).toMatchObject({
      skills: expect.any(Array), departments: expect.any(Array),
      employees: expect.arrayContaining([expect.objectContaining({ agentId: "hr-manager", name: "HR Manager" })]),
    });
    expect(result).not.toHaveProperty("requests");
    expect(result).not.toHaveProperty("audit");
    expect(result.employees.find(({ agentId }: { agentId: string }) => agentId === "hermes")).not.toHaveProperty("training");
    await expect(call("agents.list")).resolves.toMatchObject({
      agents: [{ id: "hermes" }, { id: "hr-manager", name: "HR Manager" }],
    });
  } finally {
    socket?.terminate();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
    await rm(directory, { recursive: true, force: true });
  }
});
