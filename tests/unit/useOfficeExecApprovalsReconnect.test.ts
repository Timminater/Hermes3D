import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useOfficeExecApprovals } from "@/features/agents/approvals/useOfficeExecApprovals";
import type { AgentState } from "@/features/agents/state/store";
import { GatewayClient } from "@/lib/gateway/GatewayClient";
import type { GatewayBrowserClientOptions } from "@/lib/gateway/protocol/GatewayBrowserClient";

const transport = vi.hoisted(() => ({
  options: undefined as GatewayBrowserClientOptions | undefined,
  request: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/gateway/protocol/GatewayBrowserClient", () => ({
  GatewayBrowserClient: class {
    readonly connected = true;
    constructor(readonly options: GatewayBrowserClientOptions) { transport.options = options; }
    start() { queueMicrotask(() => this.options.onHello?.({ type: "hello-ok", adapterType: "hermes", protocol: 3 })); }
    stop() {}
    request = transport.request;
  },
  clearGatewayBrowserSessionStorage: () => {},
}));

it("recovers standalone approval replays delivered before the connected Office effect subscribes", async () => {
  const client = new GatewayClient();
  const connect = () => client.connect({ gatewayUrl: "ws://standalone.test" });
  const sessionKey = "agent:hermes:main";
  const id = "approval-id";
  const requested = () => transport.options!.onEvent?.({ type: "event", event: "exec.approval.requested", payload: {
    id, managedByBackend: true, decisions: ["allow-once", "deny"],
    createdAtMs: Date.now(), expiresAtMs: Date.now() + 30_000,
    request: { agentId: "hermes", sessionKey, command: "Fixture command" },
  } });
  const agent = { agentId: "hermes", sessionKey } as AgentState;
  const getAgents = () => [agent];
  await connect();
  client.disconnect();
  await connect();
  requested();
  const { result, unmount } = renderHook(() => useOfficeExecApprovals(client, "connected", true, getAgents));
  expect(result.current.pending.approvalsByAgentId.hermes).toEqual([
    expect.objectContaining({ id, managedByBackend: true, decisions: ["allow-once", "deny"] }),
  ]);
  act(() => transport.options!.onEvent?.({ type: "event", event: "exec.approval.resolved", payload: {
    id, decision: "cancelled", ts: Date.now(),
  } }));
  expect(result.current.pending.approvalsByAgentId.hermes ?? []).toEqual([]);
  unmount();
  const late = renderHook(() => useOfficeExecApprovals(client, "connected", true, getAgents));
  expect(late.result.current.pending.approvalsByAgentId.hermes ?? []).toEqual([]);
  late.unmount();
  client.disconnect();
});
