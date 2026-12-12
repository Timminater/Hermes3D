// @vitest-environment node

import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAccessGate } from "../../server/access-gate";
import { applySecurityHeaders } from "../../server/request-security";

const TOKEN = "test-studio-access-secret";
const CLIENT = "203.0.113.5";
const makeRequest = (url: string, method = "GET", headers: Record<string, string> = {}) => ({
  url,
  method,
  socket: { remoteAddress: CLIENT },
  headers: { host: "studio.example.test", ...headers },
});

type Gate = ReturnType<typeof createAccessGate>;

const respond = (gate: Gate, req: unknown) =>
  new Promise<{ status: number; body: string; headers: Record<string, string> }>((resolve) => {
    const headers: Record<string, string> = {};
    const res = {
      statusCode: 0,
      setHeader(name: string, value: string) {
        headers[name.toLowerCase()] = value;
      },
      end(body = "") {
        resolve({ status: res.statusCode, body, headers });
      },
    };
    if (!gate.handleHttp(req, res)) res.end();
  });

const login = (gate: Gate, token: string, next = "/office", headers: Record<string, string> = {}) =>
  respond(gate, Object.assign(
    Readable.from([new URLSearchParams({ token, next }).toString()]),
    makeRequest("/studio-login", "POST", {
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    }),
  ));

const cookieValue = (cookieHeader: string) => cookieHeader.split(";")[0];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("Studio sign-in", () => {
  it("supports unprotected local mode when the token is unset", async () => {
    const gate = createAccessGate({ token: "" });
    expect(gate.allowUpgrade(makeRequest("/api/gateway/ws"))).toBe(true);
    expect((await respond(gate, makeRequest("/api/studio"))).status).toBe(0);
  });

  it("localizes the native login, errors and language change without issuing an auth cookie", async () => {
    const gate = createAccessGate({ token: TOKEN });
    const first = await respond(gate, makeRequest("/studio-login", "GET", { "accept-language": "nl-NL,en;q=0.7" }));
    expect(first.body).toContain('<html lang="nl">');
    expect(first.body).toContain("Inloggen bij Hermes3D");
    const wrong = await login(gate, "wrong", "/office", { cookie: "hermes3d-language=nl" });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toContain("Ongeldig toegangstoken voor Studio.");
    const select = await respond(gate, Object.assign(
      Readable.from(["language=nl&next=%2Foffice"]),
      makeRequest("/studio-login", "POST", { "content-type": "application/x-www-form-urlencoded" }),
    ));
    expect(select.status).toBe(303);
    expect(select.headers.location).toBe("/studio-login?next=%2Foffice");
    expect(select.headers["set-cookie"]).toMatch(/^hermes3d-language=nl;/);
    expect(gate.allowUpgrade(makeRequest("/api/gateway/ws", "GET", { cookie: cookieValue(select.headers["set-cookie"]) }))).toBe(false);
    const english = await respond(gate, makeRequest("/studio-login", "GET", {
      cookie: "hermes3d-language=en", "accept-language": "nl-NL",
    }));
    expect(english.body).toContain("Sign in to Hermes3D");
    expect(english.headers["content-language"]).toBe("en");
  });

  it("does not count missing cookies from HTTP or WebSocket requests", async () => {
    const gate = createAccessGate({ token: TOKEN });
    for (let count = 0; count < 25; count += 1) {
      expect((await respond(gate, makeRequest("/api/studio"))).status).toBe(401);
      expect(gate.allowUpgrade(makeRequest("/api/gateway/ws"))).toBe(false);
    }
    const redirect = await respond(gate, makeRequest("/office?key=" + TOKEN));
    expect(redirect.status).toBe(303);
    expect(redirect.headers.location).toBe("/studio-login?next=%2Foffice");

    const result = await login(gate, TOKEN);
    expect(result.status).toBe(303);
    expect(result.headers.location).toBe("/office");
    expect(result.headers["set-cookie"]).toContain("HttpOnly");
    expect(result.headers["set-cookie"]).toContain("SameSite=Lax");
    expect(result.headers["set-cookie"]).not.toContain(TOKEN);

    const cookie = cookieValue(result.headers["set-cookie"]);
    expect(gate.allowUpgrade(makeRequest("/api/gateway/ws", "GET", { cookie }))).toBe(true);
    expect((await respond(gate, makeRequest("/api/studio", "GET", { cookie }))).status).toBe(0);
    expect((await login(gate, TOKEN)).headers["set-cookie"]).not.toBe(result.headers["set-cookie"]);
  });

  it("expires session cookies and rejects mutated or plaintext credentials", async () => {
    vi.useFakeTimers();
    const gate = createAccessGate({ token: TOKEN });
    const result = await login(gate, TOKEN);
    const cookie = cookieValue(result.headers["set-cookie"]);
    expect(gate.allowUpgrade(makeRequest("/api/gateway/ws", "GET", { cookie }))).toBe(true);
    expect(gate.allowUpgrade(makeRequest("/api/gateway/ws", "GET", { cookie: cookie + "x" }))).toBe(false);
    expect(gate.allowUpgrade(makeRequest("/api/gateway/ws", "GET", { cookie: "studio_access=" + TOKEN }))).toBe(false);
    vi.setSystemTime(new Date(Date.now() + 13 * 60 * 60 * 1000));
    expect(gate.allowUpgrade(makeRequest("/api/gateway/ws", "GET", { cookie }))).toBe(false);
  });

  it("shares the failed credential limit across login and cookies and recovers after the window", async () => {
    vi.useFakeTimers();
    const gate = createAccessGate({ token: TOKEN });
    for (let count = 0; count < 7; count += 1) {
      expect((await login(gate, "wrong")).status).toBe(401);
    }
    const badCookie = makeRequest("/api/studio", "GET", { cookie: "studio_access=wrong" });
    expect((await respond(gate, badCookie)).status).toBe(401);
    expect(gate.allowUpgrade(badCookie)).toBe(false);
    expect((await respond(gate, badCookie)).status).toBe(429);
    expect((await login(gate, TOKEN)).status).toBe(429);
    expect((await respond(gate, makeRequest("/api/studio"))).status).toBe(401);
    vi.setSystemTime(new Date(Date.now() + 60_001));
    expect((await login(gate, TOKEN)).status).toBe(303);
  });

  it("requires a same-origin form and limits the destination to a local path", async () => {
    const gate = createAccessGate({ token: TOKEN });
    expect((await login(gate, TOKEN, "/", { origin: "https://other.example.test" })).status).toBe(403);
    for (const destination of ["//other.example.test", "/\\other.example.test", "/one/..//other.example.test"]) {
      expect((await login(gate, TOKEN, destination)).headers.location).toBe("/");
    }
  });

  it("recognizes proxy HTTPS only when explicitly trusted", async () => {
    vi.stubEnv("TRUSTED_PROXY", "");
    const gate = createAccessGate({ token: TOKEN });
    const headers = { "x-forwarded-proto": "https" };
    expect((await login(gate, TOKEN, "/", headers)).headers["set-cookie"]).not.toContain("Secure");
    vi.stubEnv("TRUSTED_PROXY", "1");
    expect((await login(gate, TOKEN, "/", {
      ...headers,
      origin: "https://studio.example.test",
    })).headers["set-cookie"]).toContain("Secure");
  });

  it("serves production HTTP assets and applies HTTPS headers on trusted TLS", () => {
    const headers: Record<string, string> = {};
    const res = { setHeader: (name: string, value: string) => { headers[name] = value; } };
    const req = makeRequest("/office", "GET", { "x-forwarded-proto": "https" });
    vi.stubEnv("TRUSTED_PROXY", "");
    applySecurityHeaders(req, res, { dev: false });
    expect(headers["Content-Security-Policy"]).toContain("'wasm-unsafe-eval'");
    expect(headers["Content-Security-Policy"]).not.toContain("upgrade-insecure-requests");
    expect(headers["Strict-Transport-Security"]).toBeUndefined();
    vi.stubEnv("TRUSTED_PROXY", "1");
    applySecurityHeaders(req, res, { dev: false });
    expect(headers["Content-Security-Policy"]).toContain("upgrade-insecure-requests");
    expect(headers["Strict-Transport-Security"]).toBe("max-age=31536000; includeSubDomains");
  });
});
