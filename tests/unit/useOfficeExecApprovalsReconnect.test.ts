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
  act(() => client.disconnect());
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
  act(() => client.disconnect());
});

it("sends a single exact pending ID, preserves a failed decision for retry, and keeps other sessions pending", async () => {
  const client = new GatewayClient();
  await client.connect({ gatewayUrl: "ws://standalone.test" });
  const profiles = [
    { agentId: "default", sessionKey: "default-active" },
    { agentId: "worker", sessionKey: "worker-active" },
  ] as AgentState[];
  const hook = renderHook(() => useOfficeExecApprovals(client, "connected", true, () => profiles));
  const firstId = '["default-old","prompt"]';
  const secondId = '["worker-active","prompt"]';
  const createdAtMs = Date.now();
  function request(id: string, agentId: string, sessionKey: string) {
    transport.options!.onEvent?.({ type: "event", event: "exec.approval.requested", payload: {
      id, managedByBackend: true, decisions: ["allow-once", "deny"],
      createdAtMs, expiresAtMs: createdAtMs + 30_000,
      request: { agentId, sessionKey, command: "Fixture command" },
    } });
  }
  act(() => {
    request(firstId, "default", "default-old");
    request(secondId, "worker", "worker-active");
    request("unscoped", "", "remote-session");
  });
  const requestMock = transport.request;
  requestMock.mockClear();
  const fail = new Error("Hermes refused the answer.");
  requestMock.mockRejectedValueOnce(fail);
  await act(async () => {
    hook.result.current.resolve("missing", "deny");
    hook.result.current.resolve(firstId, "allow-always");
    hook.result.current.resolve(firstId, "deny");
    request(firstId, "default", "default-old");
    hook.result.current.resolve(firstId, "allow-once");
  });
  expect(requestMock).toHaveBeenCalledExactlyOnceWith("exec.approval.resolve", { id: firstId, decision: "deny" });
  expect(hook.result.current.pending.approvalsByAgentId.default[0]).toMatchObject({
    id: firstId, sessionKey: "default-old", error: fail.message, resolving: false,
  });

  await act(async () => { hook.result.current.resolve(firstId, "allow-once"); });
  expect(requestMock).toHaveBeenLastCalledWith("exec.approval.resolve", { id: firstId, decision: "allow-once" });
  expect(hook.result.current.pending.approvalsByAgentId.default).toBeUndefined();
  expect(hook.result.current.pending.approvalsByAgentId.worker[0].id).toBe(secondId);
  expect(hook.result.current.pending.unscopedApprovals[0].id).toBe("unscoped");
  act(() => client.disconnect());
  expect(hook.result.current.pending).toEqual({ approvalsByAgentId: {}, unscopedApprovals: [] });
});

it("removes expired requests even without a gateway event and prevents sending an expired decision", async () => {
  vi.useFakeTimers();
  try {
    const client = new GatewayClient();
    await client.connect({ gatewayUrl: "ws://standalone.test" });
    const hook = renderHook(() => useOfficeExecApprovals(client, "connected", true, () => []));
    act(() => transport.options!.onEvent?.({ type: "event", event: "exec.approval.requested", payload: {
      id: "soon-expired", createdAtMs: Date.now(), expiresAtMs: Date.now() + 50,
      request: { command: "Fixture command" },
    } }));
    expect(hook.result.current.pending.unscopedApprovals).toHaveLength(1);
    transport.request.mockClear();
    act(() => {
      vi.advanceTimersByTime(50);
      hook.result.current.resolve("soon-expired", "deny");
      vi.advanceTimersByTime(1);
    });
    expect(transport.request).not.toHaveBeenCalled();
    expect(hook.result.current.pending.unscopedApprovals).toEqual([]);
    hook.unmount();
    client.disconnect();
  } finally {
    vi.useRealTimers();
  }
});

it("does not apply an old decision acknowledgement to a replacement request using the same ID", async () => {
  const client = new GatewayClient();
  await client.connect({ gatewayUrl: "ws://standalone.test" });
  const { result, unmount } = renderHook(() => useOfficeExecApprovals(client, "connected", true, () => []));
  const now = Date.now();
  const request = (sessionKey: string, createdAtMs: number) => transport.options!.onEvent?.({
    type: "event", event: "exec.approval.requested", payload: {
      id: "reused-id", managedByBackend: true, request: { sessionKey, command: "Fixture command" },
      createdAtMs, expiresAtMs: now + 30_000,
    },
  });
  let confirm!: (value: { ok: boolean }) => void;
  transport.request.mockImplementationOnce(() => new Promise((resolve) => { confirm = resolve; }));
  act(() => {
    request("original-session", now);
    result.current.resolve("reused-id", "deny");
    request("replacement-session", now + 1);
  });
  await act(async () => confirm({ ok: true }));
  expect(result.current.pending.unscopedApprovals).toEqual([
    expect.objectContaining({ id: "reused-id", sessionKey: "replacement-session", resolving: false }),
  ]);
  unmount();
  client.disconnect();
});
