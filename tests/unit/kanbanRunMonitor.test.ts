import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { createNativeTasks } = require("../../server/hermes-agent/native-tasks.js");
const { HermesHttpError } = require("../../server/hermes-agent/http.js");

const sessionId = `local-${"a".repeat(64)}`;
const otherSessionId = `local-${"b".repeat(64)}`;
const selected = { id: "kanban:alpha:t_1", runId: "9" };
const stamp = 1_800_000_000;

const fixture = async () => {
  const task = { id: "t_1", title: "Synthetic task", status: "running", current_run_id: 9, assignee: "worker", session_id: otherSessionId };
  const run = { id: 9, task_id: "t_1", status: "running", profile: "worker", started_at: stamp, ended_at: null };
  const admission = { kind: "owner_admitted", task_id: "t_1", run_id: 9, created_at: stamp, payload: {
    session_id: sessionId, request_id: 'kanban:["alpha","t_1",9]', db: "/private/db/path", claim_lock: "private claim lock",
  } };
  const detail = { task, runs: [run], events: [
    { kind: "spawned", task_id: "t_1", run_id: 8, created_at: stamp, payload: {} },
    { kind: "heartbeat", task_id: "t_other", run_id: 9, created_at: stamp, payload: {} },
    admission,
  ] };
  const readKanban = vi.fn(async (path: string) => {
    if (path === "/boards") return { current: "alpha", boards: [{ slug: "alpha" }, { slug: "beta" }] };
    if (path === "/board?board=alpha&include_archived=false") return { columns: [] };
    if (path.startsWith("/tasks/__hermes3d_detail_probe__")) throw new HermesHttpError(404, "task __hermes3d_detail_probe__ not found");
    if (path === "/workers/active?board=alpha") return { workers: [
      { task_id: "t_1", run_id: 9, profile: "worker", task_assignee: "worker", task_status: "running", task_title: "Synthetic task" },
      { task_id: "t_other", run_id: 10, profile: "elsewhere", task_assignee: "elsewhere", task_status: "running", task_title: "Unrelated task" },
    ] };
    if (path === "/tasks/t_1?board=alpha") return detail;
    throw new Error(`Unexpected read ${path}`);
  });
  const sourceRow = { session_id: sessionId, timestamp: stamp + 1, active: 1 };
  const page = { session_id: sessionId, profile: "worker", messages: [
    { ...sourceRow, role: "assistant", session_id: otherSessionId, content: "ancestor message" },
    { ...sourceRow, role: "assistant", timestamp: stamp - 1, content: "older message" },
    { ...sourceRow, role: "assistant", display_kind: "hidden", content: "hidden message" },
    { ...sourceRow, role: "user", content: "prompt contents" },
    { ...sourceRow, role: "assistant", content: "<think>private thoughts</think>Workers ready.\nAPI_KEY=credential value", reasoning: "raw reasoning", tool_calls: [
      { id: "call_1|item_1", function: { name: "terminal", arguments: '{"command":"private command"}' } },
      { id: "call_2", function: { name: "read_file", arguments: '{"path":"private path"}' } },
    ] },
    { ...sourceRow, role: "tool", tool_name: "terminal", tool_call_id: "call_1", content: JSON.stringify({
      output: "\u001b[32mBuild complete\u001b[0m\n\u001b]8;;https://private-url.test\u0007link\u001b]8;;\u0007\nPassword: a password\nBearer plain-secret\nhttp://u:p@secret.test/file?token=query", exit_code: 0,
    }) },
    { ...sourceRow, role: "tool", tool_name: "read_file", tool_call_id: "call_2", content: "file contents" },
    { ...sourceRow, role: "tool", tool_name: "terminal", tool_call_id: "unconfirmed", content: '{"output":"unresolved result"}' },
  ] };
  const readHttp = vi.fn(async () => page);
  const tasks = createNativeTasks(readKanban, "test-backend");
  expect(await tasks.detect()).toBe(true);
  readKanban.mockClear();
  return { tasks, readKanban, readHttp, detail, admission, page, options: { agentId: "worker", profile: "worker", selection: selected, http: readHttp } };
};

describe("native Kanban desk monitor", () => {
  it("reads only the admitted attempt and sanitizes lifecycle, tool, and terminal previews", async () => {
    const { tasks, readKanban, readHttp, options } = await fixture();
    const result = await tasks.monitor(options);
    expect(result).toMatchObject({ board: "alpha", agentId: "worker", runs: [selected], snapshot: { transcript: "available" } });
    expect(readKanban.mock.calls.map(([path]) => path)).toEqual(["/workers/active?board=alpha", "/tasks/t_1?board=alpha"]);
    expect(readHttp).toHaveBeenCalledExactlyOnceWith(
      `/api/sessions/${sessionId}/messages?profile=worker&limit=80&order=latest&inline_images=false&tool_preview_chars=4096`,
      expect.objectContaining({ includeErrorDetail: false }),
    );
    expect(result.snapshot.entries.map(({ text }: { text: string }) => text)).toEqual([
      "Kanban session admitted", "Workers ready.\n[redacted]", "terminal called", "read_file called",
      "terminal returned a result", "read_file returned a result",
    ]);
    expect(result.snapshot.terminal).toEqual([
      { text: "Build complete\nlink\n[redacted]\n[redacted]\n[redacted URL]", timestamp: (stamp + 1) * 1000, exitCode: 0 },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/private|ancestor|older message|hidden message|prompt contents|raw reasoning|file contents|unresolved result|Unrelated task|local-/i);
  });

  it("requires the board, task, profile, and current attempt to agree", async () => {
    const { tasks, readKanban, readHttp, detail, options } = await fixture();
    await expect(tasks.monitor({ ...options, selection: { ...selected, id: "kanban:beta:t_1" } })).rejects.toThrow("active Hermes Kanban board");
    expect(readKanban).not.toHaveBeenCalled();
    expect((await tasks.monitor({ ...options, selection: { ...selected, runId: "8" } })).snapshot).toBeNull();
    expect((await tasks.monitor({ ...options, profile: "elsewhere" })).snapshot).toBeNull();
    detail.task.current_run_id = 10;
    expect((await tasks.monitor(options)).snapshot).toBeNull();
    expect(readHttp).not.toHaveBeenCalled();
  });

  it("takes no session from the originating card or a mismatched native admission", async () => {
    const { tasks, readHttp, admission, options } = await fixture();
    admission.payload.request_id = 'kanban:["beta","t_1",9]';
    expect((await tasks.monitor(options)).snapshot).toMatchObject({ transcript: "waiting", terminal: [] });
    admission.payload.request_id = 'kanban:["alpha","t_1",9]';
    admission.payload.session_id = otherSessionId;
    expect((await tasks.monitor(options)).snapshot).toMatchObject({ transcript: "waiting", terminal: [] });
    expect(readHttp).not.toHaveBeenCalled();
  });

  it("withholds a differently stamped transcript and bounds a large activity response", async () => {
    const { tasks, page, options } = await fixture();
    page.profile = "elsewhere";
    expect((await tasks.monitor(options)).snapshot).toMatchObject({ transcript: "unavailable", terminal: [] });
    page.profile = "worker";
    page.messages = Array.from({ length: 140 }, (_, index) => ({
      session_id: sessionId, role: "assistant", timestamp: stamp + index, active: 1, content: "z".repeat(1000),
    }));
    const result = await tasks.monitor(options);
    expect(result.snapshot.entries).toHaveLength(48);
    expect(result.snapshot.entries.at(-1).text).toHaveLength(600);
  });
});
