const WORKER_LIMIT = 256;
const RUN_OPTION_LIMIT = 12;
const ENTRY_LIMIT = 48;
const TERMINAL_LIMIT = 12;
const READ_OPTIONS = { timeoutMs: 4_000, includeErrorDetail: false };

const EVENT_LABELS = new Map([
  ["claimed", "Worker claimed the task"],
  ["spawned", "Worker process started"],
  ["owner_admitted", "Kanban session admitted"],
  ["worker_bound", "Worker attached to the run"],
  ["heartbeat", "Worker heartbeat"],
  ["completed", "Task completed"],
  ["blocked", "Task blocked"],
  ["timed_out", "Run timed out"],
  ["crashed", "Worker crashed"],
]);

const taskIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const workerSessionPattern = /^local-[a-f0-9]{64}$/;
const toolNamePattern = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const toolIds = (value) => typeof value === "string" && value.length <= 256
  ? value.split("|").filter(Boolean) : [];
const canonicalProfile = (value) => typeof value === "string" ? value.trim().toLowerCase() : "";
const asRunId = (value) => Number.isSafeInteger(value) && value > 0 ? String(value) : null;
const toMilliseconds = (value) => Number.isFinite(value) && value > 0 && value < 10_000_000_000
  ? Math.round(value * 1000) : null;

const redactPreview = (value, limit) => {
  if (typeof value !== "string") return "";
  if (value.length > 12_000) return "[Large text omitted]";
  // Strip terminal escape sequences before matching credentials that they may split.
  const escape = String.fromCodePoint(27);
  const text = value
    .replace(new RegExp(`${escape}\\][^${escape}\\u0007]*(?:\\u0007|${escape}\\\\|$)`, "g"), "")
    .replace(new RegExp(`${escape}\\[[0-?]*[ -/]*[@-~]`, "g"), "")
    .replace(/[\p{Cc}\p{Cf}]/gu, (character) => character === "\n" ? character : "")
    .replace(/<(think|thinking|analysis|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/gi, "[redacted]")
    .replace(/\b(?:https?|ssh|ftp):\/\/[^\s<>"'`]+/gi, "[redacted URL]")
    .replace(/\b(?:Bearer|Basic)[ \t]+[^\s,;"']+/gi, "[redacted]")
    .replace(/(?:\b|--)[\w-]*(?:password|passwd|secret|token|api[_-]?key|authorization|cookie|credential|connection[_-]?string|private[_-]?key)[\w-]*["']?\s*(?:[:=]|(?<=-[\w-]{1,80})[ \t])[^\n]*/gi, "[redacted]")
    .replace(/\b(?:(?:gh[pousr]_|github_pat_|sk[-_]|xox[baprs]-|AKIA|ASIA)[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, "[redacted]")
    .trim();
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
};

const getSession = (events, board, taskId, runId, originatingSession) => {
  const admissions = events.filter((event) => event.kind === "owner_admitted");
  if (admissions.length !== 1) return null;
  const { payload } = admissions[0];
  const requestId = `kanban:${JSON.stringify([board, taskId, Number(runId)])}`;
  return payload?.request_id === requestId && typeof payload.session_id === "string" && workerSessionPattern.test(payload.session_id) &&
    payload.session_id !== originatingSession ? payload.session_id : null;
};

const readMessages = (response, sessionId, profile, startedAt) => {
  if (response?.session_id !== sessionId || response.profile !== profile || !Array.isArray(response.messages)) return null;
  const entries = [];
  const terminal = [];
  const calls = new Map();
  for (const row of response.messages.slice(-80)) {
    const timestamp = toMilliseconds(row?.timestamp);
    // Native can include ancestor rows in the transcript page. Match every row,
    // including tool responses, to the exact session this attempt owns.
    if (row?.session_id !== sessionId || !timestamp || timestamp < startedAt ||
        row.active !== 1 || row.display_kind === "hidden" || row._compressed_summary) continue;
    if (row.role === "assistant") {
      const output = redactPreview(row.display_content ?? row.content, 600);
      if (output) entries.push({ kind: "assistant", text: output, timestamp });
      for (const call of Array.isArray(row.tool_calls) ? row.tool_calls.slice(0, 12) : []) {
        const name = call?.function?.name;
        const ids = [call?.id, call?.call_id, call?.response_item_id].flatMap(toolIds);
        if (!ids.length || !toolNamePattern.test(name ?? "")) continue;
        const entry = { name };
        for (const id of new Set(ids)) calls.set(id, calls.has(id) ? null : entry);
        entries.push({ kind: "tool", text: `${name} called`, timestamp });
      }
    } else if (row.role === "tool") {
      // Responses-style providers can join the call and item ID with a pipe in
      // either row. Only project a tool result with one unambiguous issuing call.
      const candidates = new Set(toolIds(row.tool_call_id).filter((id) => calls.has(id)).map((id) => calls.get(id)));
      const name = candidates.size === 1 ? candidates.values().next().value?.name : null;
      if (!name || (row.tool_name && row.tool_name !== name)) continue;
      entries.push({ kind: "tool", text: `${name} returned a result`, timestamp });
      if (name !== "terminal" || row.content_truncated || typeof row.content !== "string" || row.content.length > 4_096) continue;
      try {
        const result = JSON.parse(row.content);
        const output = redactPreview(result?.output, 1_000);
        const exitCode = Number.isSafeInteger(result?.exit_code) ? result.exit_code : null;
        if (output || exitCode !== null) terminal.push({ text: output, timestamp, exitCode });
      } catch {
        // A terminal result can be clipped by the native history page.
      }
    }
  }
  return { entries, terminal: terminal.slice(-TERMINAL_LIMIT) };
};

const readKanbanMonitor = async ({ kanban, http, board, agentId, profile, selected, signal }) => {
  const options = { ...READ_OPTIONS, signal };
  const boardQuery = `board=${encodeURIComponent(board)}`;
  const response = await kanban(`/workers/active?${boardQuery}`, options);
  if (!Array.isArray(response?.workers)) throw new Error("Native Kanban returned an invalid worker list.");
  const runs = response.workers.slice(-WORKER_LIMIT).flatMap((worker) => {
    const runId = asRunId(worker?.run_id);
    const taskId = worker?.task_id;
    if (worker?.task_status !== "running" || !runId || typeof taskId !== "string" || !taskIdPattern.test(taskId) ||
        canonicalProfile(worker.profile) !== profile || canonicalProfile(worker.task_assignee) !== profile) return [];
    return [{ id: `kanban:${board}:${taskId}`, taskId, runId, title: redactPreview(worker.task_title, 160) || taskId }];
  }).reverse().slice(0, RUN_OPTION_LIMIT);
  const target = selected ? runs.find((run) => run.id === selected.id && run.runId === selected.runId) : runs[0];
  const result = { board, agentId, runs, snapshot: null };
  if (!target) return result;

  const { taskId, runId } = target;
  const detail = await kanban(`/tasks/${encodeURIComponent(taskId)}?${boardQuery}`, options);
  const task = detail?.task;
  const run = Array.isArray(detail?.runs) && detail.runs.find((row) => row?.task_id === taskId && asRunId(row.id) === runId);
  const startedAt = toMilliseconds(run?.started_at);
  if (task?.id !== taskId || task.status !== "running" || asRunId(task.current_run_id) !== runId ||
      canonicalProfile(task.assignee) !== profile || canonicalProfile(run?.profile) !== profile ||
      run.status !== "running" || run.ended_at !== null || !startedAt) return result;

  const events = Array.isArray(detail.events) ? detail.events.filter((event) =>
    event?.task_id === taskId && asRunId(event.run_id) === runId && (toMilliseconds(event.created_at) ?? 0) >= startedAt) : [];
  const entries = events.slice(-ENTRY_LIMIT).flatMap((event) => {
    const text = EVENT_LABELS.get(event.kind);
    return text ? [{ kind: "lifecycle", text, timestamp: toMilliseconds(event.created_at) }] : [];
  });
  const sessionId = getSession(events, board, taskId, runId, task.session_id);
  let transcript = null;
  if (sessionId) {
    const query = new URLSearchParams({ profile, limit: "80", order: "latest", inline_images: "false", tool_preview_chars: "4096" });
    try {
      const page = await http(`/api/sessions/${encodeURIComponent(sessionId)}/messages?${query}`, options);
      transcript = readMessages(page, sessionId, profile, startedAt);
    } catch (error) {
      if (signal?.aborted) throw error;
      // Preserve the scoped lifecycle when the profile's transcript API is unavailable.
    }
  }
  return {
    ...result,
    snapshot: {
      ...target,
      transcript: transcript ? "available" : sessionId ? "unavailable" : "waiting",
      entries: [...entries, ...(transcript?.entries ?? [])].sort((a, b) => a.timestamp - b.timestamp).slice(-ENTRY_LIMIT),
      terminal: transcript?.terminal ?? [],
    },
  };
};

module.exports = { readKanbanMonitor };
