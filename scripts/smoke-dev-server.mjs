import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";

const getFreePort = async () => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
};

const connect = (url, options) => {
  const socket = new WebSocket(url, { handshakeTimeout: 5000, ...options });
  socket.on("error", () => {});
  return socket;
};

const rejectedUpgrade = async (socket) => {
  const response = await Promise.race([
    once(socket, "unexpected-response").then(([, res]) => res),
    once(socket, "open").then(() => { throw new Error("Unexpected WebSocket upgrade."); }),
  ]);
  response.resume();
  socket.terminate();
  return response.statusCode;
};

const main = async () => {
  const upstream = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(upstream, "listening");
  upstream.on("connection", (peer) => {
    peer.on("message", (raw) => {
      const frame = JSON.parse(String(raw));
      peer.send(JSON.stringify({ type: "res", id: frame.id, ok: frame.params?.auth?.token === "smoke-gateway-token" }));
    });
  });
  const port = await getFreePort();
  const origin = `http://127.0.0.1:${port}`;
  const wsOrigin = `ws://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server/index.js", "--dev"], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      HTTPS: "false",
      TRUSTED_PROXY: "0",
      STUDIO_ACCESS_TOKEN: "smoke-studio-token",
      HERMES3D_GATEWAY_URL: `ws://127.0.0.1:${upstream.address().port}`,
      HERMES3D_GATEWAY_ADAPTER_TYPE: "hermes",
      HERMES3D_GATEWAY_TOKEN: "smoke-gateway-token",
      UPSTREAM_ALLOWLIST: "127.0.0.1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  const recordLogs = (chunk) => { logs = (logs + String(chunk)).slice(-10_000); };
  child.stdout.on("data", recordLogs);
  child.stderr.on("data", recordLogs);

  try {
    const deadline = Date.now() + 60_000;
    let cookie;
    while (!cookie && Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`Dev server exited early with code ${child.exitCode}.`);
      try {
        const response = await fetch(origin + "/studio-login", {
          method: "POST",
          body: new URLSearchParams({ token: "smoke-studio-token" }),
          redirect: "manual",
          signal: AbortSignal.timeout(2000),
        });
        if (response.status === 303) cookie = response.headers.get("set-cookie")?.split(";")[0];
        await response.body?.cancel();
      } catch {
        // The socket becomes available once Next has finished preparing.
      }
      if (!cookie) await sleep(500);
    }
    assert.ok(cookie, "Dev server did not issue a session cookie.");
    const health = await fetch(origin + "/api/health", {
      headers: { cookie },
      signal: AbortSignal.timeout(30_000),
    });
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, service: "hermes3d", buildId: "development" });
    assert.equal(health.headers.get("x-hermes3d-build"), "development");

    assert.equal(await rejectedUpgrade(connect(wsOrigin + "/api/gateway/ws")), 401);
    assert.equal(await rejectedUpgrade(connect(wsOrigin + "/unexpected", { headers: { cookie } })), 404);
    assert.equal(await rejectedUpgrade(connect(wsOrigin + "/api/gateway/ws", {
      headers: { cookie, origin: "http://other.example.test" },
    })), 403);
    const gateway = connect(wsOrigin + "/api/gateway/ws", { headers: { cookie, origin } });
    try {
      await once(gateway, "open");
      gateway.send(JSON.stringify({ type: "req", id: "smoke", method: "connect" }));
      const [raw] = await once(gateway, "message", { signal: AbortSignal.timeout(5000) });
      assert.deepEqual(JSON.parse(String(raw)), { type: "res", id: "smoke", ok: true });
    } finally {
      gateway.terminate();
    }
    const hmrUrl = wsOrigin + "/_next/hmr?id=smoke";
    assert.equal(await rejectedUpgrade(connect(hmrUrl, { headers: { origin } })), 401);
    assert.equal(await rejectedUpgrade(connect(hmrUrl, {
      headers: { cookie, origin: "http://other.example.test" },
    })), 403);
    const hmr = connect(hmrUrl, { headers: { cookie, origin } });
    try {
      await once(hmr, "open");
    } finally {
      hmr.terminate();
    }
    process.stdout.write("OK development sign-in, health, gateway and HMR routing\n");
  } catch (error) {
    process.stderr.write(logs);
    throw error;
  } finally {
    child.kill("SIGTERM");
    for (const socket of upstream.clients) socket.terminate();
    upstream.close();
    if (child.exitCode === null) await Promise.race([once(child, "exit"), sleep(2000)]);
  }
};

main().catch((err) => {
  process.stderr.write(String(err?.stack || err) + "\n");
  process.exitCode = 1;
});
