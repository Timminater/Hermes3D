import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs/promises";
import { WebSocket } from "ws";

const [, , url, mode, receipt] = process.argv;
const token = process.env.SMOKE_ADAPTER_TOKEN;
const runId = "container-run";
const message = "Test fixture only";

async function smokeAdapter() {
  assert.ok(token);
  const ws = new WebSocket(url, { handshakeTimeout: 5000 });
  try {
    await once(ws, "open");
    const pending = new Map();
    const events = [];
    ws.on("message", (raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === "event") {
        events.push(frame);
        return;
      }
      const request = pending.get(frame.id);
      if (!request) return;
      pending.delete(frame.id);
      if (frame.ok) request.resolve(frame.payload);
      else request.reject(Object.assign(new Error(frame.error.message), { code: frame.error.code }));
    });
    let next = 0;
    const call = (method, params) => new Promise((resolve, reject) => {
      const id = `smoke-${++next}`;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ type: "req", id, method, params }));
    });
    if (mode === "unauthorized") {
      await assert.rejects(call("connect", { auth: { token: "wrong-token" } }), { code: "unauthorized" });
      return;
    }
    const hello = await call("connect", { auth: { token } });
    assert.equal(hello.adapterType, "hermes");
    assert.ok(!hello.features.methods.includes("cron.run"));

    if (mode === "write") {
      const { agentId } = await call("agents.create", { name: "Container smoke" });
      const sessionKey = `agent:${agentId}:main`;
      await call("agents.files.set", { agentId, name: "AGENTS.md", content: "Persistent container role" });
      assert.deepEqual(await call("chat.send", { sessionKey, message, idempotencyKey: runId }), {
        status: "started",
        runId,
      });
      assert.deepEqual(await call("agent.wait", { runId }), { status: "ok" });
      assert.ok(events.some((event) => event.event === "chat" && event.payload.state === "final"));
      await fs.writeFile(receipt, JSON.stringify({ agentId, sessionKey }));
      console.log("Container writes and chat acknowledged.");
      return;
    }

    assert.equal(mode, "read");
    const { agentId, sessionKey } = JSON.parse(await fs.readFile(receipt, "utf8"));
    const { agents } = await call("agents.list");
    assert.ok(agents.some((agent) => agent.id === agentId && agent.name === "Container smoke"));
    const { file } = await call("agents.files.get", { agentId, name: "AGENTS.md" });
    assert.equal(file.content, "Persistent container role");
    const { messages } = await call("chat.history", { sessionKey });
    assert.deepEqual(messages.map(({ content }) => content), [message, "Local fixture response"]);
    assert.deepEqual(await call("chat.send", { sessionKey, message, idempotencyKey: runId }), {
      status: "completed",
      runId,
    });
    await assert.rejects(
      call("chat.send", { sessionKey, message: "Different content", idempotencyKey: runId }),
      { code: "CONFLICT" },
    );
    console.log("Fresh adapter container restored the agent, role file, chat, and idempotent run receipt.");
  } finally {
    ws.terminate();
  }
}

const timeout = setTimeout(() => {
  console.error("Container smoke timed out.");
  process.exit(1);
}, 15_000);
smokeAdapter().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => clearTimeout(timeout));
