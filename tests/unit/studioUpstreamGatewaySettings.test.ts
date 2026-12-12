import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { GET, PUT } from "@/app/api/studio/route";
import { loadUpstreamGatewaySettings } from "../../server/studio-settings";

const makeTempDir = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

describe("server studio upstream gateway settings", () => {
  const priorStateDir = process.env.HERMES_STATE_DIR;
  let tempDir: string | null = null;

  afterEach(() => {
    if (priorStateDir === undefined) delete process.env.HERMES_STATE_DIR;
    else process.env.HERMES_STATE_DIR = priorStateDir;
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it("falls back to hermes.json token/port when studio settings are missing", async () => {
    tempDir = makeTempDir("studio-upstream-hermes-defaults");
    process.env.HERMES_STATE_DIR = tempDir;

    fs.writeFileSync(
      path.join(tempDir, "hermes.json"),
      JSON.stringify({ gateway: { port: 18790, auth: { token: "tok" } } }, null, 2),
      "utf8"
    );

    const settings = loadUpstreamGatewaySettings(process.env);
    expect(settings.url).toBe("ws://localhost:18790");
    expect(settings.token).toBe("tok");
  });

  it("keeps a configured URL and never reuses a local token for a different endpoint", async () => {
    tempDir = makeTempDir("studio-upstream-url-keep");
    process.env.HERMES_STATE_DIR = tempDir;

    fs.mkdirSync(path.join(tempDir, "hermes3d"), { recursive: true });
    fs.writeFileSync(
      path.join(tempDir, "hermes3d", "settings.json"),
      JSON.stringify({ gateway: { url: "ws://gateway.example:18789", token: "" } }, null, 2),
      "utf8"
    );
    fs.writeFileSync(
      path.join(tempDir, "hermes.json"),
      JSON.stringify({ gateway: { port: 18789, auth: { token: "tok-local" } } }, null, 2),
      "utf8"
    );

    const settings = loadUpstreamGatewaySettings(process.env);
    expect(settings.url).toBe("ws://gateway.example:18789");
    expect(settings.token).toBe("");
  });

  it("uses the same explicit deployment override across Studio API and WS without persisting it", async () => {
    tempDir = makeTempDir("studio-upstream-runtime-env");
    const stateDir = tempDir;
    const savedPath = path.join(stateDir, "hermes3d", "settings.json");
    const oldEnv = process.env;
    process.env = {
      ...oldEnv,
      HERMES_STATE_DIR: stateDir,
      HERMES3D_GATEWAY_URL: "http://native.example:9119",
      HERMES3D_GATEWAY_TOKEN: "deployment-secret",
      HERMES3D_GATEWAY_ADAPTER_TYPE: "hermes-agent",
    };
    try {
      const put = await PUT(new Request("http://studio.example/api/studio", {
        method: "PUT",
        body: JSON.stringify({ gateway: { url: "ws://saved.example:18789", token: "saved-token" } }),
      }));
      expect(put.status).toBe(200);
      const response = await GET();
      const publicBody = await response.text();
      const payload = JSON.parse(publicBody);
      expect(publicBody).not.toContain("deployment-secret");
      expect(publicBody).not.toContain("saved-token");
      expect(payload.settings.gateway).toMatchObject({
        url: "http://native.example:9119",
        tokenConfigured: true,
        adapterType: "hermes-agent",
      });
      expect(loadUpstreamGatewaySettings()).toMatchObject({
        url: "http://native.example:9119",
        token: "deployment-secret",
        adapterType: "hermes-agent",
      });
      expect(JSON.parse(fs.readFileSync(savedPath, "utf8")).gateway).toMatchObject({
        url: "ws://saved.example:18789",
        token: "saved-token",
      });
      delete process.env.HERMES3D_GATEWAY_URL;
      expect(loadUpstreamGatewaySettings().url).toBe("ws://saved.example:18789");
    } finally {
      process.env = oldEnv;
    }
  });
});
