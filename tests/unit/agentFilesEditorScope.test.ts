import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAgentFilesEditor } from "@/features/agents/hooks/useAgentFilesEditor";
import type { GatewayClient, GatewayStatus } from "@/lib/gateway/GatewayClient";

const deferred = () => {
  let finish = () => {};
  const promise = new Promise<void>((resolve) => { finish = resolve; });
  return { promise, finish };
};

afterEach(cleanup);

const response = (agentId: string, name: string, content: string) => ({
  workspace: `/profiles/${agentId}`,
  file: { path: `/profiles/${agentId}/${name}`, missing: false, content },
});

describe("agent profile file editor isolation", () => {
  it("clears old drafts and refuses writes while the new profile's files are unverified", async () => {
    const pending = deferred();
    const hello = { adapterType: "hermes-agent", features: { methods: ["agents.files.get", "agents.files.set"] } };
    const call = vi.fn(async (_method: string, input: { agentId: string; name: string; content?: string }) => {
      if (input.agentId === "second") {
        await pending.promise;
        if (input.name === "SOUL.md") throw new Error("Symlink was refused");
      }
      return response(input.agentId, input.name, input.content ?? `${input.agentId} ${input.name}`);
    });
    const client = { call, getLastHello: () => hello } as unknown as GatewayClient;
    const { result, rerender } = renderHook(({ agentId }) => useAgentFilesEditor({ client, agentId }),
      { initialProps: { agentId: "first" } });
    await waitFor(() => expect(result.current.agentFiles["SOUL.md"].content).toBe("first SOUL.md"));
    act(() => result.current.setAgentFileContent("SOUL.md", "Private first-profile draft"));
    expect(result.current.agentFilesDirty).toBe(true);
    const staleSave = result.current.saveAgentFiles;
    rerender({ agentId: "second" });
    expect(result.current.agentFiles["SOUL.md"].content).toBe("");
    expect(result.current.agentFilesDirty).toBe(false);
    await expect(staleSave()).resolves.toBe(false);
    await expect(result.current.saveAgentFiles()).resolves.toBe(false);
    act(pending.finish);
    await waitFor(() => expect(result.current.agentFileErrors["SOUL.md"]).toBe("Symlink was refused"));
    expect(result.current.agentFiles["AGENTS.md"].content).toBe("second AGENTS.md");
    act(() => result.current.setAgentFileContent("SOUL.md", "Must not be written"));
    expect(result.current.agentFilesDirty).toBe(false);
    expect(call.mock.calls.filter(([method]) => method === "agents.files.set")).toEqual([]);
  });

  it("ignores a late save response and keeps new connection files separate with the same agent ID", async () => {
    const pending = deferred();
    let lastStatus: (status: GatewayStatus) => void = () => {};
    let backend = "one";
    let hello = { adapterType: "hermes-agent", nativeOperationScope: backend, features: { methods: ["agents.files.set"] } };
    const oldFiles = new Map<string, string>();
    const call = vi.fn(async (method: string, input: { agentId: string; name: string; content?: string }) => {
      if (method === "agents.files.set") {
        await pending.promise;
        oldFiles.set(input.name, input.content ?? "");
        return { ok: true };
      }
      return response(input.agentId, input.name, backend === "one" ? oldFiles.get(input.name) ?? "Backend one" : "Backend two");
    });
    const client = { call, getLastHello: () => hello, onStatus: (listener: typeof lastStatus) => {
      lastStatus = listener;
      listener("connected");
      return () => {};
    } } as unknown as GatewayClient;
    const { result } = renderHook(() => useAgentFilesEditor({ client, agentId: "common-agent" }));
    await waitFor(() => expect(result.current.agentFiles["SOUL.md"].content).toBe("Backend one"));
    act(() => result.current.setAgentFileContent("SOUL.md", "Unacknowledged first-backend edit"));
    let firstSave: Promise<boolean> | undefined;
    act(() => { firstSave = result.current.saveAgentFiles(); });
    act(() => lastStatus("disconnected"));
    expect(result.current.agentFiles["SOUL.md"].content).toBe("");
    backend = "two";
    hello = { ...hello, nativeOperationScope: backend };
    act(() => lastStatus("connected"));
    await waitFor(() => expect(result.current.agentFiles["SOUL.md"].content).toBe("Backend two"));
    await act(async () => { pending.finish(); await expect(firstSave).resolves.toBe(false); });
    expect(result.current.agentFiles["SOUL.md"].content).toBe("Backend two");
    expect(result.current.agentFilesSaving).toBe(false);
    expect(result.current.agentFilesDirty).toBe(false);
    expect(call.mock.calls.filter(([method]) => method === "agents.files.set")).toHaveLength(1);
  });
});
