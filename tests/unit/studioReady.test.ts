// @vitest-environment node

import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { waitForStudioReady } from "../../scripts/studio-ready.mjs";
import { createAccessGate } from "../../server/access-gate";
import { allowHttpOrigin } from "../../server/request-security";

const TOKEN = "studio-ready-fixture";
const HEALTH = { ok: true, service: "hermes3d", buildId: "test" };

const withStudio = async (
  options: { token?: string; health?: object },
  test: (origin: string, paths: string[]) => Promise<void>,
) => {
  const gate = createAccessGate(options);
  const paths: string[] = [];
  const server = createServer((request, response) => {
    paths.push(request.url ?? "");
    if (!allowHttpOrigin(request, response) || gate.handleHttp(request, response)) return;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(options.health ?? HEALTH));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await test(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, paths);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};

describe("standalone Studio readiness", () => {
  it("checks actual health after getting a Studio session cookie", async () => {
    await withStudio({ token: TOKEN }, async (origin, paths) => {
      await waitForStudioReady({ origin, token: TOKEN });
      expect(paths).toEqual(["/api/health", "/studio-login", "/api/health"]);
    });
  });

  it("does not mark 401 as ready and does not retry rejected credentials", async () => {
    await withStudio({ token: TOKEN }, async (origin, paths) => {
      await expect(waitForStudioReady({ origin, token: "" })).rejects.toThrow("requires a valid Studio access token");
      await expect(waitForStudioReady({ origin, token: "wrong-fixture" })).rejects.toThrow("Studio sign-in failed");
      expect(paths).toEqual(["/api/health", "/api/health", "/studio-login"]);
    });
  });

  it("requires a successful Hermes3D health response even without a gate", async () => {
    await withStudio({}, async (origin, paths) => {
      await waitForStudioReady({ origin, token: "" });
      expect(paths).toEqual(["/api/health"]);
    });
    await withStudio({ health: { ok: true, service: "different-service" } }, async (origin) => {
      await expect(waitForStudioReady({ origin, token: "", timeoutMs: 200, pollMs: 25 }))
        .rejects.toThrow("did not report a healthy application in time");
    });
  });
});
