"use strict";

const { createHash } = require("crypto");

const TEAM_RUN_METHODS = ["team.runs.start", "team.runs.get", "team.runs.list", "team.runs.wait", "team.runs.cancel"];
const MIN_MEMBERS = 2;
const MAX_MEMBERS = 6;
const MAX_ACTIVE_TEAMS = 2;
const MAX_WAITERS_PER_TEAM = 16;
const MAX_WAIT_MS = 25_000;
const TEAM_TIMEOUT = new Error("The team run timed out.");
const TEAM_CANCELLED = new Error("The team run was cancelled.");

function clean(value, maxLength) {
  return typeof value === "string" && value.length <= maxLength ? value.trim() : "";
}

function validateStoredTeamRun(run, key) {
  return run && run.runId === key && typeof run.fingerprint === "string" && typeof run.goal === "string"
    && Number.isFinite(run.createdAt) && Number.isFinite(run.deadlineAt)
    && Array.isArray(run.members) && run.members.length >= MIN_MEMBERS && run.members.length <= MAX_MEMBERS
    && run.members.every((member) => member && ["agentId", "agentName", "runId", "sessionKey", "task"]
      .every((field) => typeof member[field] === "string"));
}

function createTeamRuns({ state, defaultAgentId, sessionKeyFor, isBusy, isAvailable = () => true, newRunId, runFingerprint, startMember, redact, warn, timeoutMs }) {
  const active = new Map();
  const invalid = (message) => ({ code: "INVALID_REQUEST", message });
  const notFound = () => ({ code: "NOT_FOUND", message: "Team run does not exist." });

  function project(run, summary = false) {
    const { runReceipts } = state.get();
    const operation = active.get(run.runId);
    const members = run.members.map((member) => {
      const receipt = runReceipts.get(member.runId);
      let status = receipt?.status;
      if (status === "started") status = operation ? "running" : "interrupted";
      if (status === "aborted") status = receipt.outcome === "timed_out" ? "timed_out" : "cancelled";
      status ||= "interrupted";
      if (summary) return { status };
      return { ...member, status, response: receipt?.response, responseTruncated: receipt?.responseTruncated, error: receipt?.error };
    });
    const counts = { running: 0, completed: 0, failed: 0, timed_out: 0, cancelled: 0, interrupted: 0 };
    for (const member of members) counts[member.status]++;
    let status;
    if (counts.running) status = operation.signal.aborted ? "stopping" : "running";
    else if (counts.interrupted) status = "interrupted";
    else if (counts.completed === members.length) status = "completed";
    else if (counts.completed) status = "partial";
    else if (counts.timed_out) status = "timed_out";
    else if (counts.failed) status = "failed";
    else status = "cancelled";
    const result = { runId: run.runId, goal: run.goal, createdAt: run.createdAt, deadlineAt: run.deadlineAt, status, counts };
    return summary ? { ...result, goal: result.goal.slice(0, 120) } : { ...result, members };
  }

  function start(params, parent) {
    const parentSignal = parent?.signal;
    parentSignal?.throwIfAborted();
    const key = parent ? parent.runId : clean(params.idempotencyKey, 128);
    const goal = clean(params.goal, 4_000);
    const { assignments } = params;
    if (!key || !goal || !Array.isArray(assignments) || assignments.length < MIN_MEMBERS || assignments.length > MAX_MEMBERS) {
      return invalid("Provide an idempotency key, a goal, and assignments for two to six agents.");
    }
    const tasks = assignments.map((entry) => ({ agentId: clean(entry?.agentId, 512), task: clean(entry?.task, 4_000) }));
    if (tasks.some(({ agentId, task }) => !agentId || !task || agentId === defaultAgentId)
      || new Set(tasks.map(({ agentId }) => agentId)).size !== tasks.length) {
      return invalid("Each assignment requires a task and a different specialist agent.");
    }
    const fingerprint = createHash("sha256").update(JSON.stringify([goal, tasks])).digest("hex");
    const scope = parent ? ["orchestrator", key, fingerprint] : ["operator", key];
    const runId = `team-${createHash("sha256").update(JSON.stringify(scope)).digest("hex")}`;
    const { teamRuns, agentRegistry, runReceipts } = state.get();
    const previous = teamRuns.get(runId);
    if (previous) {
      return previous.fingerprint === fingerprint ? { run: project(previous) }
        : { code: "CONFLICT", message: "The idempotency key was already used for a different team assignment." };
    }
    if (active.size >= MAX_ACTIVE_TEAMS) return { code: "BUSY", message: "Two team runs are already active." };
    const agents = tasks.map(({ agentId }) => agentRegistry.get(agentId));
    if (agents.some((agent) => !agent || !isAvailable(agent.id))) return invalid("An assigned agent is unavailable.");
    if (tasks.some(({ agentId }) => isBusy(agentId))) return { code: "BUSY", message: "An assigned agent is already working." };

    const reserved = new Set();
    const members = tasks.map(({ agentId, task }, index) => {
      let memberRunId;
      do memberRunId = newRunId();
      while (runReceipts.has(memberRunId) || reserved.has(memberRunId));
      reserved.add(memberRunId);
      return { agentId, agentName: redact(agents[index].name), runId: memberRunId,
        sessionKey: sessionKeyFor(agentId), task: redact(task) };
    });
    const work = members.map((member, index) => ({
      ...member,
      agent: agents[index],
      message: `Shared team goal\n${goal}\n\nYour assignment\n${tasks[index].task}`,
    }));
    const createdAt = Date.now();
    const run = { runId, fingerprint, goal: redact(goal), createdAt, deadlineAt: createdAt + timeoutMs, members };
    // Publish the entire reservation before any provider calls. These identities are never replayed.
    state.change(["teamRuns", "runReceipts"], (next) => {
      next.teamRuns.set(runId, run);
      for (const member of work) {
        next.runReceipts.set(member.runId, { status: "started", fingerprint: runFingerprint(member.sessionKey, member.message), teamRunId: runId });
      }
    });

    const controller = new AbortController();
    const signal = parentSignal ? AbortSignal.any([controller.signal, parentSignal]) : controller.signal;
    const operation = { controller, signal, waiters: new Set() };
    const timer = setTimeout(() => controller.abort(TEAM_TIMEOUT), Math.max(0, run.deadlineAt - Date.now()));
    timer.unref();
    active.set(runId, operation);
    const jobs = work.map((member) => startMember(member, runId, signal));
    operation.done = Promise.allSettled(jobs).then((results) => {
      clearTimeout(timer);
      active.delete(runId);
      for (const wake of operation.waiters) wake();
      if (results.some((result) => result.status === "rejected")) warn("A team member could not finish normally.");
    });
    return { run: project(run) };
  }

  async function delegate(params, parent) {
    const result = start(params, parent);
    if (!result.run) return result;
    await active.get(result.run.runId)?.done;
    return { run: project(state.get().teamRuns.get(result.run.runId)) };
  }

  async function handle(method, params) {
    if (method === "team.runs.start") return start(params);
    const { teamRuns } = state.get();
    if (method === "team.runs.list") {
      const limit = Number.isSafeInteger(params.limit) ? Math.min(20, Math.max(1, params.limit)) : 10;
      return { runs: [...teamRuns.values()].slice(-limit).reverse().map((run) => project(run, true)) };
    }
    const run = teamRuns.get(params.runId);
    if (!run) return notFound();
    const operation = active.get(run.runId);
    if (method === "team.runs.cancel") operation?.controller.abort(TEAM_CANCELLED);
    if (method === "team.runs.wait" && operation) {
      const duration = Number.isFinite(params.timeoutMs) ? Math.min(MAX_WAIT_MS, Math.max(0, params.timeoutMs)) : 10_000;
      if (duration && operation.waiters.size >= MAX_WAITERS_PER_TEAM) {
        return { code: "BUSY", message: "Too many clients are waiting on this run. Check its current status instead." };
      }
      if (duration) await new Promise((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          operation.waiters.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, duration);
        operation.waiters.add(wake);
      });
    }
    return { run: project(run) };
  }

  return { delegate, handle };
}

module.exports = { createTeamRuns, validateStoredTeamRun, TEAM_RUN_METHODS, TEAM_TIMEOUT };
