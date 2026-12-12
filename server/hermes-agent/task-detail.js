const { toIsoTime } = require("./kanban");

const HISTORY_LIMIT = 25;
const DETAIL_TEXT_LIMIT = 4_000;

const asText = (value, limit = DETAIL_TEXT_LIMIT) => {
  if (typeof value !== "string" || !value.trim()) return null;
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
};

const asId = (value) => {
  if (Number.isSafeInteger(value) && value > 0) return String(value);
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null;
};

const projectHistory = (rows, taskId, mapRow) => {
  // The upstream route orders each history in ascending time order.
  // Verify every row's task ID before sending any data from the selected task.
  if (!Array.isArray(rows) || rows.some((row) => row?.task_id !== taskId || !asId(row.id))) {
    throw new Error("Hermes returned invalid task activity.");
  }
  return { total: rows.length, items: rows.slice(-HISTORY_LIMIT).reverse().map(mapRow) };
};

const projectKanbanTaskDetail = (result, id, { taskId, board }) => {
  const task = result?.task;
  const status = asText(task?.status, 64);
  if (task?.id !== taskId || !status) throw new Error("Hermes did not confirm the requested task.");

  return {
    id,
    taskId,
    board,
    status,
    currentRunId: asId(task.current_run_id),
    blockKind: status === "blocked" ? asText(task.block_kind, 64) : null,
    summary: asText(task.latest_summary),
    result: asText(task.result),
    events: projectHistory(result.events, taskId, (event) => ({
      id: asId(event.id),
      kind: asText(event.kind, 128),
      occurredAt: toIsoTime(event.created_at),
      runId: asId(event.run_id),
    })),
    comments: projectHistory(result.comments, taskId, (comment) => ({
      id: asId(comment.id),
      author: asText(comment.author, 128),
      body: asText(comment.body),
      occurredAt: toIsoTime(comment.created_at),
    })),
    runs: result.runs === undefined ? null : projectHistory(result.runs, taskId, (run) => ({
      id: asId(run.id),
      profile: asText(run.profile, 128),
      status: asText(run.status, 64),
      outcome: asText(run.outcome, 64),
      startedAt: toIsoTime(run.started_at),
      endedAt: toIsoTime(run.ended_at),
      summary: asText(run.summary),
      error: asText(run.error),
    })),
  };
};

module.exports = { projectKanbanTaskDetail };
