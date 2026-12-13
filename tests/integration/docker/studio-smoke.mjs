import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";

const [origin, mode, buildId] = process.argv.slice(2);
const studioToken = process.env.SMOKE_STUDIO_TOKEN;
assert.ok(studioToken);
let cookie;
for (let retry = 0; retry < 60 && !cookie; retry += 1) {
  try {
    const response = await fetch(origin + "/studio-login", {
      method: "POST",
      headers: { origin },
      body: new URLSearchParams({ token: studioToken }),
      redirect: "manual",
      signal: AbortSignal.timeout(1000),
    });
    if (response.status === 303) cookie = response.headers.get("set-cookie").split(";")[0];
    await response.body?.cancel();
  } catch {}
  if (!cookie) await sleep(500);
}
assert.ok(cookie);
assert.ok(!cookie.includes(studioToken));
const headers = { cookie };
const health = await fetch(origin + "/api/health", { headers });
assert.equal(health.status, 200);
assert.equal(health.headers.get("x-hermes3d-build"), buildId);
assert.deepEqual(await health.json(), { ok: true, service: "hermes3d", buildId });
assert.ok(!health.headers.get("content-security-policy").includes("upgrade-insecure-requests"));
assert.equal(health.headers.get("strict-transport-security"), null);
assert.equal((await fetch(origin + "/api/health")).status, 401);

const settingsUrl = origin + "/api/studio";
if (mode === "write") {
  const editor = await fetch(origin + "/office/builder", { headers, redirect: "manual" });
  assert.equal(editor.status, 307);
  assert.equal(editor.headers.get("location"), "/office?edit=1");
  const builder = await fetch(origin + "/office/map-builder", { headers });
  assert.equal(builder.status, 200);
  assert.ok((await builder.text()).includes("builder controls"), "Missing office builder controls.");
  const crossOrigin = await fetch(settingsUrl, {
    method: "PUT",
    headers: { cookie, origin: "http://elsewhere.invalid" },
    body: "{}",
  });
  assert.equal(crossOrigin.status, 403);
  const write = await fetch(settingsUrl, {
    method: "PUT",
    headers: { ...headers, origin, "content-type": "application/json" },
    body: JSON.stringify({
      gateway: { url: "ws://saved.example.test:18789", token: "saved-fixture" },
      office: { "ws://adapter:18789": { title: "Runtime Smoke Office" } },
    }),
  });
  assert.equal(write.status, 200);
}
const response = await fetch(settingsUrl, { headers });
const settingsBody = await response.text();
assert.ok(process.env.SMOKE_ADAPTER_TOKEN);
assert.ok(!settingsBody.includes(process.env.SMOKE_ADAPTER_TOKEN));
assert.ok(!settingsBody.includes("saved-fixture"));
const { settings } = JSON.parse(settingsBody);
assert.equal(settings.gateway.url, "ws://adapter:18789");
assert.equal(settings.gateway.tokenConfigured, true);
assert.equal(settings.office["ws://adapter:18789"].title, "Runtime Smoke Office");

const preferencesUrl = origin + "/api/office/preferences";
const savedPreferences = {
  revision: 1,
  furnitureRevision: 1,
  onboardingCompleted: true,
  furniture: [],
};
if (mode === "write") {
  const updateHeaders = { ...headers, origin, "content-type": "application/json" };
  const initial = await fetch(preferencesUrl, { headers });
  assert.equal(initial.status, 200);
  assert.deepEqual((await initial.json()).preferences, {
    revision: 0,
    furnitureRevision: 0,
    onboardingCompleted: null,
    furniture: null,
  });
  const put = await fetch(preferencesUrl, {
    method: "PUT",
    headers: updateHeaders,
    body: JSON.stringify({ expectedRevision: 0, furniture: [], onboardingCompleted: true }),
  });
  assert.equal(put.status, 200);
  assert.deepEqual((await put.json()).preferences, savedPreferences);

  const stale = await fetch(preferencesUrl, {
    method: "PUT",
    headers: updateHeaders,
    body: JSON.stringify({ expectedRevision: 0, onboardingCompleted: false }),
  });
  assert.equal(stale.status, 409);
  assert.deepEqual((await stale.json()).preferences, savedPreferences);
}
const preferences = await fetch(preferencesUrl, { headers });
assert.equal(preferences.status, 200);
assert.deepEqual((await preferences.json()).preferences, savedPreferences);
console.log("Shared office preferences " + mode + ": revision 1, furniture revision 1, empty furniture and completed onboarding.");

const ws = new WebSocket(origin.replace(/^http/, "ws") + "/api/gateway/ws", {
  headers: { cookie, origin },
  handshakeTimeout: 5000,
});
try {
  const responses = [];
  ws.on("message", (raw) => responses.push(JSON.parse(String(raw))));
  await once(ws, "open");
  ws.send(JSON.stringify({
    type: "req", id: "container-smoke", method: "connect",
    params: { device: { id: "test", publicKey: "test", signature: "test", nonce: "test", signedAt: 0 } },
  }));
  for (let retry = 0; retry < 30 && !responses.some((event) => event.id === "container-smoke"); retry += 1) await sleep(100);
  const handshake = responses.find((event) => event.id === "container-smoke");
  assert.equal(handshake?.ok, true);
  assert.equal(handshake?.payload.type, "hello-ok");
} finally {
  ws.terminate();
}
console.log("Container " + mode + ": build identity, HTTP policy, deployment configuration, state and sibling adapter verified.");
