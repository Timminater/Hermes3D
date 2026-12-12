// @vitest-environment node
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

import { createNativeTasks } from "../../server/hermes-agent/native-tasks";

const { HermesHttpError } = createRequire(import.meta.url)("../../server/hermes-agent/http") as
  typeof import("../../server/hermes-agent/http");

const taskId = "t_91a5dab2";
const id = `kanban:project-2:${taskId}`;
const when = 1_787_223_224;
const detail = () => ({
  task: { id: taskId, status: "running", current_run_id: 8, latest_summary: "Check passed" },
  events: [{ id: 32, task_id: taskId, kind: "claimed", created_at: when, run_id: 8,
    payload: { lock: "private-worker-lock" } }],
  comments: [{ id: 6, task_id: taskId, body: "Check the result", author: "operator", created_at: when }],
  runs: [{ id: 8, task_id: taskId, profile: "qa-worker", status: "running", started_at: when,
    ended_at: null, metadata: { workspace_path: "private-worker-path" } }],
});

describe("native Kanban task detail", () => {
  it("only discovers detail on an empty board when the task route handles the probe", async () => {
    const request = vi.fn(async (path: string) => {
      if (path === "/boards") return { boards: [{ slug: "empty" }], current: "empty" };
      if (path === "/board?board=empty&include_archived=false") return { columns: [] };
      throw new HermesHttpError(404, "Not Found");
    });
    const tasks = createNativeTasks(request, "detail-test");
    expect(await tasks.detect()).toBe(true);
    expect(tasks.supportsDetail()).toBe(false);
    request.mockImplementation(async (path) => {
      if (path === "/tasks/__hermes3d_detail_probe__?board=empty") {
        throw new HermesHttpError(404, "task __hermes3d_detail_probe__ not found");
      }
      return path === "/boards" ? { boards: [{ slug: "empty" }], current: "empty" } : { columns: [] };
    });
    expect(await tasks.detect()).toBe(true);
    expect(tasks.supportsDetail()).toBe(true);
  });

  it("reads only the requested board and ID and projects the actual event, comment and run identities", async () => {
    const request = vi.fn(async () => detail());
    const tasks = createNativeTasks(request, "detail-test");

    const result = await tasks.detail(id);
    expect(request.mock.calls).toEqual([[`/tasks/${taskId}?board=project-2`]]);
    expect(result).toMatchObject({
      id, board: "project-2", taskId, status: "running", currentRunId: "8", summary: "Check passed",
      events: { total: 1, items: [{ id: "32", kind: "claimed", runId: "8", occurredAt: new Date(when * 1000).toISOString() }] },
      comments: { total: 1, items: [{ id: "6", author: "operator", body: "Check the result" }] },
      runs: { total: 1, items: [{ id: "8", profile: "qa-worker", status: "running", endedAt: null }] },
    });
    expect(JSON.stringify(result)).not.toContain("private-worker");
  });

  it("rejects local IDs, malformed targets and responses with activity for another task", async () => {
    const request = vi.fn(async () => detail());
    const tasks = createNativeTasks(request, "detail-test");
    await expect(tasks.detail(taskId)).rejects.toThrow("Kanban task ID");
    await expect(tasks.detail(`kanban:${taskId}`)).rejects.toThrow("task ID");
    await expect(tasks.detail(`kanban:project-2:../${taskId}`)).rejects.toThrow("task ID");
    expect(request).not.toHaveBeenCalled();

    request.mockResolvedValueOnce({ ...detail(), task: { ...detail().task, id: "t_another" } });
    await expect(tasks.detail(id)).rejects.toThrow("did not confirm the requested task");
    for (const key of ["events", "comments", "runs"] as const) {
      const source = detail();
      request.mockResolvedValueOnce({ ...source, [key]: [{ ...source[key][0], task_id: "t_another" }] });
      await expect(tasks.detail(id)).rejects.toThrow("invalid task activity");
    }
    request.mockRejectedValueOnce(new Error("Task not found"));
    await expect(tasks.detail(id)).rejects.toThrow("Task not found");
  });

  it("bounds history and distinguishes empty history from an upstream without run rows", async () => {
    const source = detail();
    const request = vi.fn(async () => ({
      ...source,
      events: Array.from({ length: 28 }, (_, index) => ({ ...source.events[0], id: index + 1 })),
      comments: [],
      runs: [],
    }));
    const tasks = createNativeTasks(request, "detail-test");
    const result = await tasks.detail(id);
    expect(result.events).toMatchObject({ total: 28 });
    expect(result.events.items).toHaveLength(25);
    expect(result.events.items[0].id).toBe("28");
    expect(result.events.items.at(-1)?.id).toBe("4");
    expect(result.comments).toEqual({ total: 0, items: [] });
    expect(result.runs).toEqual({ total: 0, items: [] });

    const legacy = createNativeTasks(async () => ({ task: source.task, events: [], comments: [] }), "detail-legacy-test");
    expect((await legacy.detail(id)).runs).toBeNull();
  });
});
