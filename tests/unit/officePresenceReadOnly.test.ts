import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/office/presence/route";

const gateway = vi.hoisted(() => ({
  connect: vi.fn(),
  request: vi.fn(async (method: string) => {
    if (method === "agents.list") {
      return { mainKey: "main", agents: [{ id: "main", name: "Remote coordinator" }] };
    }
    if (method === "status") {
      return { sessions: { byAgent: [{ agentId: "main", recent: [{ key: "agent:main:main", updatedAt: Date.now() }] }] } };
    }
    throw new Error(`Unexpected remote RPC: ${method}`);
  }),
  close: vi.fn(),
}));

vi.mock("@/lib/gateway/nodeGatewayClient", () => ({
  NodeGatewayClient: class {
    connect = gateway.connect;
    request = gateway.request;
    close = gateway.close;
  },
  buildAgentMainSessionKey: (id: string, key: string) => `agent:${id}:${key}`,
}));
vi.mock("@/lib/studio/settings-store", () => ({ loadStudioSettings: () => ({}) }));
vi.mock("@/lib/studio/settings", () => ({
  resolveOfficePreference: () => ({
    remoteOfficeEnabled: true,
    remoteOfficeGatewayUrl: "ws://127.0.0.1:18789",
  }),
}));

it("uses read-only metadata for remote gateway display presence with a known session", async () => {
  const response = await GET(new Request("http://localhost/api/office/presence?source=remote_gateway&roster=1"));
  expect(response.ok).toBe(true);
  expect(await response.json()).toMatchObject({ agents: [{ agentId: "main", name: "Remote coordinator", state: "working" }] });
  expect(gateway.request.mock.calls).toEqual([["agents.list", {}], ["status", {}]]);
  expect(gateway.close).toHaveBeenCalledOnce();
});
