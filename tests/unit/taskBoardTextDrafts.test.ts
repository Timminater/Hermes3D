import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useTaskBoardController } from "@/features/office/tasks/useTaskBoardController";
import type { OfficeStandupController } from "@/features/office/hooks/useOfficeStandupController";
import { GatewayClient } from "@/lib/gateway/GatewayClient";
import { createStudioSettingsCoordinator } from "@/lib/studio/coordinator";
import type { GatewayTaskRecord } from "@/lib/tasks/gateway";

const base: GatewayTaskRecord = {
  id: "kanban:default:t_fixture",
  title: "Initial title",
  description: "",
  status: "inbox",
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

afterEach(() => vi.unstubAllGlobals());

it("retains newer typing through an older gateway acknowledgement and readback", async () => {
  const firstWrite = deferred<GatewayTaskRecord>();
  const lateRead = deferred<{ board: string; tasks: GatewayTaskRecord[] }>();
  const writes: unknown[] = [];
  let listRequests = 0;
  let failNext = false;
  const client = new GatewayClient();
  vi.spyOn(client, "getLastHello").mockReturnValue({ type: "hello-ok", protocol: 3, features: { methods: ["tasks.update"] } });
  vi.spyOn(client, "call").mockImplementation(async (method, params) => {
    if (method === "tasks.list") {
      listRequests += 1;
      return listRequests === 1 ? { board: "default", tasks: [base] } : lateRead.promise;
    }
    if (method === "tasks.update") {
      writes.push(params);
      if (writes.length === 1) return firstWrite.promise;
      if (failNext) throw new Error("Fixture task write failed");
      const change = params as { title?: string; description?: string };
      return { ...base, ...change, title: change.title?.trim() ?? base.title };
    }
    throw new Error(`Unexpected method ${method}`);
  });
  vi.stubGlobal("fetch", vi.fn().mockImplementation((route: string) => Promise.resolve(
    Response.json(route === "/api/task-store" ? { tasks: [] } : { settings: null }),
  )));
  const settingsCoordinator = createStudioSettingsCoordinator();
  const props: Parameters<typeof useTaskBoardController>[0] = {
    gatewayUrl: "ws://fixture.invalid",
    settingsCoordinator,
    client,
    status: "connected",
    cronEnabled: false,
    nativeKanban: true,
    runLog: [],
    agents: [],
    standup: { config: null } as OfficeStandupController,
  };
  const { result } = renderHook(() => useTaskBoardController(props));
  await waitFor(() => expect(result.current.state.cards.some((card) => card.id === base.id)).toBe(true));
  act(() => result.current.selectCard(base.id));
  act(() => void result.current.updateCard(base.id, { title: "Draft " }, "draft"));
  expect(result.current.selectedCard?.title).toBe("Draft ");
  act(() => { void result.current.updateCard(base.id, { title: "Draft " }, "save"); });
  await waitFor(() => expect(writes).toEqual([{ id: base.id, title: "Draft " }]));
  act(() => { void result.current.refreshRemoteTasks(); });
  act(() => void result.current.updateCard(base.id, { title: "Draft continues " }, "draft"));
  await act(async () => firstWrite.resolve({ ...base, title: "Draft" }));
  expect(result.current.selectedCard?.title).toBe("Draft continues ");
  await act(async () => result.current.updateCard(base.id, { title: "Draft continues " }, "save"));
  await act(async () => lateRead.resolve({ board: "default", tasks: [base] }));
  expect(result.current.selectedCard?.title).toBe("Draft continues");

  const description = "  first line\\nsecond line  ";
  failNext = true;
  act(() => void result.current.updateCard(base.id, { description }, "draft"));
  await act(async () => result.current.updateCard(base.id, { description }, "save"));
  expect(result.current.gatewayTasksError).toBe("Fixture task write failed");
  expect(result.current.selectedCard?.description).toBe(description);
});
