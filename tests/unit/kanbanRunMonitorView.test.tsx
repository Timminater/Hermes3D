import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MonitorImmersiveContent } from "@/features/retro-office/overlays/MonitorImmersiveContent";
import type { OfficeDeskMonitor } from "@/lib/office/deskMonitor";
import type { KanbanMonitorResult, LoadKanbanRunMonitor } from "@/lib/tasks/kanbanMonitor";

const preview: OfficeDeskMonitor = {
  agentId: "worker", agentName: "Worker", mode: "idle", title: "Idle",
  subtitle: "Chat preview status", browserUrl: null, updatedAt: null, live: false,
  entries: [], editor: null,
};

const runA = { id: "kanban:alpha:t_1", taskId: "t_1", runId: "9", title: "Run A" };
const runB = { id: "kanban:alpha:t_2", taskId: "t_2", runId: "10", title: "Run B" };
const result = (run = runA): KanbanMonitorResult => ({
  agentId: "worker", board: "alpha", runs: [runA, runB],
  snapshot: { ...run, transcript: "available", entries: [
    { kind: "tool", text: `Tool for ${run.title}`, timestamp: 1_800_000_000_000 },
  ], terminal: [{ text: `Output for ${run.title}`, timestamp: 1_800_000_000_000, exitCode: 0 }] },
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("immersive desk monitor", () => {
  it("releases polling on preview, deselection and unmount and discards late results", async () => {
    vi.useFakeTimers();
    let completeLatestRead!: (value: KanbanMonitorResult) => void;
    const load = vi.fn<LoadKanbanRunMonitor>().mockResolvedValueOnce(result())
      .mockImplementation(() => new Promise((resolve) => { completeLatestRead = resolve; }));
    const view = render(<MonitorImmersiveContent monitor={preview} loadRunMonitor={load} />);
    await act(async () => {});
    expect(screen.getByText("Tool for Run A")).toBeInTheDocument();
    expect(screen.getByText("Output for Run A")).toBeInTheDocument();
    expect(screen.queryByText(/Chat preview status/)).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Active run" }), { target: { value: `${runB.id}:${runB.runId}` } });
    expect(load).toHaveBeenLastCalledWith("worker", runB);
    expect(screen.queryByText("Output for Run A")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Desk preview" }));
    await act(async () => completeLatestRead(result(runB)));
    expect(screen.queryByText("Output for Run B")).toBeNull();
    expect(screen.getByText(/Chat preview status/)).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(12_000));
    expect(load).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Kanban activity" }));
    expect(load).toHaveBeenCalledTimes(3);
    view.unmount();
    await act(async () => {
      completeLatestRead(result());
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("updates a live run and immediately clears the snapshot on disconnect", async () => {
    vi.useFakeTimers();
    const load = vi.fn<LoadKanbanRunMonitor>().mockResolvedValueOnce(result())
      .mockResolvedValue({ agentId: "worker", board: "alpha", runs: [], snapshot: null });
    const view = render(<MonitorImmersiveContent monitor={preview} loadRunMonitor={load} />);
    await act(async () => {});
    expect(screen.getByText("Output for Run A")).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.getByRole("status")).toHaveTextContent("No active Kanban run");
    view.rerender(<MonitorImmersiveContent monitor={preview} loadRunMonitor={null} />);
    expect(screen.getByRole("status")).toHaveTextContent("Native Kanban monitoring is unavailable");
    await act(async () => vi.advanceTimersByTimeAsync(12_000));
    expect(load).toHaveBeenCalledTimes(2);
  });
});
