/** Read-only Kanban worker activity, shared by tabs connected to one backend. */
const DEFAULT_KANBAN_ACTIVITY_INTERVAL_MS = 15_000;
const KANBAN_ACTIVITY_LEASE_MS = 90_000;
const MAX_BACKENDS = 16;
const MAX_BOARDS_PER_POLL = 12;
const MAX_WORKERS_PER_BOARD = 256;

const resolveKanbanActivityIntervalMs = (env = process.env) => {
  const value = env.HERMES3D_KANBAN_ACTIVITY_INTERVAL_MS?.trim();
  const interval = value ? Number(value) : DEFAULT_KANBAN_ACTIVITY_INTERVAL_MS;
  if (!Number.isFinite(interval) || interval < 0) return DEFAULT_KANBAN_ACTIVITY_INTERVAL_MS;
  return interval === 0 ? 0 : Math.min(60_000, Math.max(2_000, Math.floor(interval)));
};

const text = (value) => typeof value === "string" ? value.trim() : "";

const readWorkers = (board, response) => {
  if (!Array.isArray(response?.workers)) throw new Error("Invalid Kanban worker response.");
  return response.workers.slice(0, MAX_WORKERS_PER_BOARD).flatMap((worker) => {
    const profile = text(worker?.profile) || text(worker?.task_assignee);
    const taskId = text(worker?.task_id);
    const runId = Number.isSafeInteger(worker?.run_id) ? String(worker.run_id) : text(worker?.run_id);
    if (!profile || !taskId || !runId) return [];
    return [{
      key: `kanban:${encodeURIComponent(board)}:${encodeURIComponent(taskId)}:${encodeURIComponent(runId)}`,
      profile,
      title: (text(worker.task_title) || taskId).slice(0, 240),
    }];
  });
};

const createKanbanActivityWatcher = ({ request, publish, intervalMs, log }) => {
  let current = new Map();
  const active = () => {
    const now = Date.now();
    return [...current.values()].filter((entry) => now - entry.observedAt < KANBAN_ACTIVITY_LEASE_MS)
      .flatMap((entry) => entry.runs.map((run) => ({ ...run, observedAt: entry.observedAt })));
  };
  let timer;
  let offset = 0;
  let stopped = false;
  let lastError = "";

  const schedule = (delay) => {
    timer = setTimeout(poll, delay);
    timer.unref?.();
  };

  const poll = async () => {
    try {
      const response = await request("/boards");
      if (!Array.isArray(response?.boards)) throw new Error("Invalid Kanban boards response.");
      const boards = [...new Set(response.boards.filter((board) => Number(board?.counts?.running) > 0)
        .map((board) => text(board.slug)).filter(Boolean))].sort();
      const next = new Map(boards.flatMap((board) => current.has(board) ? [[board, current.get(board)]] : []));
      const start = offset % Math.max(1, boards.length);
      const selected = [...boards.slice(start), ...boards.slice(0, start)].slice(0, MAX_BOARDS_PER_POLL);
      offset = start + selected.length;
      const results = await Promise.allSettled(selected.map(async (board) => {
        const workers = await request(`/workers/active?board=${encodeURIComponent(board)}`);
        next.set(board, { runs: readWorkers(board, workers), observedAt: Date.now() });
      }));
      if (stopped) return;
      current = next;
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
      publish(active());
      lastError = "";
    } catch (error) {
      if (!stopped) publish(active());
      if (!stopped && error.message !== lastError) {
        lastError = error.message;
        log(`[kanban-activity] ${lastError}`);
      }
    } finally {
      if (!stopped) schedule(intervalMs);
    }
  };

  schedule(1_000);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
};

const watchers = new Map();

const subscribeKanbanActivity = ({ backend, request, intervalMs, log, onSnapshot }) => {
  if (!(intervalMs > 0)) return () => {};
  let watcher = watchers.get(backend);
  if (!watcher) {
    if (watchers.size >= MAX_BACKENDS) return () => {};
    const subscribers = new Set();
    watcher = { subscribers, snapshot: [], stop: null };
    const publish = (snapshot) => {
      watcher.snapshot = snapshot;
      for (const subscriber of subscribers) subscriber(snapshot);
    };
    watcher.stop = createKanbanActivityWatcher({ request, publish, intervalMs, log });
    watchers.set(backend, watcher);
  }
  watcher.subscribers.add(onSnapshot);
  // Wait until the bridge has sent hello-ok before replaying the latest snapshot.
  const replay = setImmediate(() => {
    if (watcher.subscribers.has(onSnapshot)) {
      onSnapshot(watcher.snapshot.filter((run) => Date.now() - run.observedAt < KANBAN_ACTIVITY_LEASE_MS));
    }
  });
  return () => {
    clearImmediate(replay);
    watcher.subscribers.delete(onSnapshot);
    if (watcher.subscribers.size === 0) {
      watcher.stop();
      watchers.delete(backend);
    }
  };
};

module.exports = { subscribeKanbanActivity, resolveKanbanActivityIntervalMs, KANBAN_ACTIVITY_LEASE_MS };
