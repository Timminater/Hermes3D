const {
  KANBAN_TASK_ID_PREFIX, toHermes3dKanbanTaskRecord, toHermes3dKanbanTasks,
  toKanbanPatchBody, toKanbanCreateBody,
} = require("./kanban");
const { HermesHttpError } = require("./http");
const { runOnce } = require("./replay");
const { projectKanbanTaskDetail } = require("./task-detail");
const { readKanbanMonitor } = require("./kanban-monitor");

const isSlug = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
const taskIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const boardQuery = (board) => `?board=${encodeURIComponent(board)}`;
const taskPath = (board, taskId) => `/tasks/${encodeURIComponent(taskId)}${boardQuery(board)}`;
const DETAILS_PROBE_ID = "__hermes3d_detail_probe__";

const createNativeTasks = (request, backend) => {
  let board;
  let detailSupported = false;
  const readBoard = async (target, includeArchived = false, options = undefined) => {
    const response = await request(`/board${boardQuery(target)}&include_archived=${includeArchived}`, options);
    if (!Array.isArray(response?.columns) || response.columns.some((column) => !Array.isArray(column?.tasks))) {
      throw new Error("Invalid Hermes Kanban board.");
    }
    return response;
  };
  const detectDetail = async (target, options) => {
    try {
      await request(taskPath(target, DETAILS_PROBE_ID), options);
      return false;
    } catch (error) {
      // Hermes generates t_* task IDs. The plugin's task-specific 404 confirms
      // this read route even on an empty board without reading another card.
      return error instanceof HermesHttpError && error.status === 404 &&
        error.detail === `task ${DETAILS_PROBE_ID} not found`;
    }
  };
  const readSelectedBoard = async (options) => {
    const available = await request("/boards", options);
    if (!Array.isArray(available?.boards) || !isSlug(available.current) ||
        !available.boards.some((entry) => entry?.slug === available.current)) {
      throw new Error("Invalid Hermes Kanban board selection.");
    }
    return available.current;
  };
  const detect = async (options = undefined) => {
    detailSupported = false;
    try {
      const selected = await readSelectedBoard(options);
      const [, supported] = await Promise.all([readBoard(selected, false, options), detectDetail(selected, options)]);
      board = selected;
      detailSupported = supported;
      return true;
    } catch (error) {
      if (error instanceof HermesHttpError && [404, 405].includes(error.status)) return false;
      throw error;
    }
  };
  const requireBoard = (value) => {
    if (!isSlug(value)) throw new Error("An explicit Hermes Kanban board is required.");
    return value;
  };
  const taskTarget = (id) => {
    if (typeof id !== "string" || !id.startsWith(KANBAN_TASK_ID_PREFIX)) {
      throw new Error("This is not a Hermes Kanban task ID.");
    }
    const [targetBoard, taskId, ...rest] = id.slice(KANBAN_TASK_ID_PREFIX.length).split(":");
    requireBoard(targetBoard);
    if (!taskIdPattern.test(taskId ?? "") || rest.length) throw new Error("Invalid Hermes Kanban task ID.");
    return { taskId, board: targetBoard, path: taskPath(targetBoard, taskId) };
  };
  const checkedTask = (result, targetBoard, expected) => {
    const task = toHermes3dKanbanTaskRecord(result?.task, targetBoard);
    if (!task || (expected && task.id !== expected)) throw new Error("Hermes did not confirm the requested task.");
    return task;
  };
  return {
    detect,
    supportsDetail: () => detailSupported,
    async list({ includeArchived = true, refreshBoard = false } = {}) {
      if (!board && !await detect()) throw new HermesHttpError(404, "Kanban is unavailable");
      const selected = refreshBoard === true ? await readSelectedBoard() : board;
      const result = await readBoard(selected, includeArchived !== false);
      return { tasks: toHermes3dKanbanTasks(result, selected), board: selected };
    },
    async detail(id) {
      const target = taskTarget(id);
      const result = await request(target.path);
      return projectKanbanTaskDetail(result, id, target);
    },
    async monitor({ agentId, profile, selection, http, signal }) {
      const currentBoard = requireBoard(board);
      if (selection != null) {
        const target = taskTarget(selection.id);
        if (target.board !== currentBoard || typeof selection.runId !== "string" ||
            !/^[1-9][0-9]{0,15}$/.test(selection.runId)) {
          throw new Error("The requested run is outside the active Hermes Kanban board.");
        }
      }
      return readKanbanMonitor({
        kanban: request, http, board: currentBoard, agentId, profile, selected: selection, signal,
      });
    },
    create(params) {
      const targetBoard = requireBoard(params.board);
      const body = toKanbanCreateBody(params);
      // Do not parallelize repeated submissions. The upstream idempotency
      // lookup happens before its write transaction on supported releases.
      return runOnce(`${backend}:kanban`, params.idempotencyKey, { targetBoard, body }, async () => {
        // Upstream excludes archived cards from its idempotency lookup.
        const existing = (await readBoard(targetBoard, true)).columns;
        const matches = existing.flatMap((column) => column.tasks ?? [])
          .filter((task) => task.idempotency_key === body.idempotency_key);
        if (matches.length > 1) throw new Error("Hermes returned duplicate operation keys.");
        if (matches.length === 1) {
          const task = matches[0];
          if (task.title !== body.title || (task.body ?? "") !== (body.body ?? "") ||
              (task.assignee ?? "") !== (body.assignee ?? "")) throw new Error("Idempotency key already belongs to a different task.");
          return checkedTask({ task }, targetBoard);
        }
        return checkedTask(await request(`/tasks${boardQuery(targetBoard)}`, { method: "POST", body }), targetBoard);
      }, { nativeIdempotency: true });
    },
    async update(params) {
      const target = taskTarget(params.id);
      const body = toKanbanPatchBody(params);
      if (!Object.keys(body).length) throw new Error("No supported Kanban task changes supplied.");
      return checkedTask(await request(target.path, { method: "PATCH", body }),
        target.board, params.id);
    },
    async remove(id) {
      const target = taskTarget(id);
      const result = await request(target.path, { method: "DELETE" });
      if (result?.deleted !== true || result.task_id !== target.taskId) {
        throw new Error("Hermes did not confirm the task deletion.");
      }
      return { ok: true, removed: true };
    },
  };
};

module.exports = { createNativeTasks };
