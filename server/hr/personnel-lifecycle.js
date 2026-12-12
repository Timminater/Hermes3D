"use strict";

const { createHash, randomUUID } = require("node:crypto");
const { onboardingForDepartment, specialistHeading } = require("./personnel-staffing");

const PROTECTED_IDS = new Set(["hermes", "hr-manager"]);
const OPEN_REQUEST_STATES = new Set(["pending", "planned"]);
const MAX_MEMORY_BYTES = 256_000;
const TEMPORARY_APPOINTMENT_MS = 30 * 24 * 60 * 60 * 1_000;

function isProtected(office, employee) {
  return PROTECTED_IDS.has(employee.agentId) || employee.protected === true || office.policy.protectedIds.includes(employee.agentId);
}

function employeeFor(office, state, agentId) {
  const employee = typeof agentId === "string" && office.employees.find((entry) => entry.agentId === agentId);
  if (!employee || !state.agentRegistry.has(agentId)) throw new Error("Employee profile does not exist.");
  return employee;
}

function hasRunningWork(office, agentId, isBusy) {
  return isBusy(agentId) || office.requests.some((request) => request.agentId === agentId && request.status === "running");
}

function requireIdle(office, agentId, isBusy) {
  if (hasRunningWork(office, agentId, isBusy)) throw new Error("Wait for the employee's in-flight work to finish.");
}

function hasScheduledJobs(state, agentId) {
  return [...state.cronJobs.values()].some((job) => job.agentId === agentId && job.enabled !== false);
}

function openRequests(office, agentId) {
  return office.requests.filter((request) => request.agentId === agentId && OPEN_REQUEST_STATES.has(request.status));
}

function canExpire(office, state, agentId) {
  return !hasScheduledJobs(state, agentId) && !openRequests(office, agentId).length &&
    !office.requests.some((request) => request.agentId === agentId && request.status === "running");
}

function roleLabel(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 80 || /[\r\n\u2028\u2029]/u.test(value.trim())) {
    throw new Error(`Provide a single-line employee ${label} of at most 80 characters.`);
  }
  return value.trim();
}

function knowledge(state, agentId) {
  const memory = state.agentFiles.get(`${agentId}/MEMORY.md`) ?? "";
  const sessions = [...state.conversationHistory.entries()]
    .filter(([key, messages]) => key.startsWith(`agent:${agentId}:`) && messages.length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const hash = createHash("sha256").update(JSON.stringify(memory));
  for (const session of sessions) hash.update(JSON.stringify(session));
  const digest = hash.digest("hex");
  return { memory, hasChats: sessions.length > 0, digest };
}

function replaceEmployee(office, employee, patch) {
  office.employees = office.employees.map((entry) => entry.agentId === employee.agentId ? { ...entry, ...patch } : entry);
}

function transfer({ office, state, employee, params, now, isBusy, log, redact }) {
  const { agentId } = employee;
  const target = employeeFor(office, state, params.targetId);
  if (target.agentId === agentId || target.status !== "active") throw new Error("Select a different active employee to receive the handover.");
  if (isProtected(office, target)) throw new Error("Protected employees cannot receive a handover.");
  requireIdle(office, target.agentId, isBusy);
  const pending = openRequests(office, agentId);
  if (target.temporary && Number.isFinite(target.expiresAt) &&
    (target.expiresAt <= now || pending.some(({ dueAt }) => Number.isFinite(dueAt) && dueAt >= target.expiresAt))) {
    throw new Error("Select a recipient whose appointment covers the outstanding work.");
  }
  if (params.notes !== undefined && (typeof params.notes !== "string" || params.notes.length > 4_000)) {
    throw new Error("Handover notes must be at most 4000 characters.");
  }
  const source = knowledge(state, agentId);
  const notes = params.notes?.trim() ?? "";
  if (!source.memory.trim() && !notes && !pending.length) throw new Error("Enter a handover note or select an employee with saved memory or outstanding work.");
  const key = `${target.agentId}/MEMORY.md`;
  const handoverId = randomUUID();
  const marker = `<!-- hr-handover:${handoverId} -->`;
  const endMarker = `<!-- end hr-handover:${handoverId} -->`;
  const taskNotes = pending.map(({ id, task }) => `- ${id}${task ? `: ${redact(task)}` : ""}`).join("\n");
  const body = [notes && redact(notes), source.memory && redact(source.memory), taskNotes && `Outstanding HR assignments:\n${taskNotes}`].filter(Boolean).join("\n\n");
  const handover = [marker, `### Handover from ${agentId}`,
    "Reference material from HR. Follow your current role and permissions. Review waiting assignments with the operator before starting work.",
    body.split("\n").map((line) => `> ${line}`).join("\n"), endMarker].join("\n\n");
  const memory = [state.agentFiles.get(key), handover].filter(Boolean).join("\n\n");
  if (Buffer.byteLength(memory) > MAX_MEMORY_BYTES) throw new Error("The handover would exceed the receiving employee's 256 KB memory limit.");

  state.agentFiles.set(key, memory);
  const transferredIds = new Set(pending.map(({ id }) => id));
  office.requests = office.requests.map((request) => transferredIds.has(request.id)
    ? { ...request, agentId: target.agentId, model: target.model || request.model }
    : request);
  replaceEmployee(office, employee, {
    handover: { targetId: target.agentId, at: now, knowledgeDigest: source.digest, marker, endMarker,
      blockDigest: createHash("sha256").update(handover).digest("hex"), summarizedChats: Boolean(notes) },
  });
  log("transfer", `Handed over ${pending.length} outstanding assignments from ${agentId} to ${target.agentId}.`);
}

function handoverRetained(state, handover) {
  if (!handover || !state.agentRegistry.has(handover.targetId) || !handover.marker || !handover.endMarker) return false;
  const targetMemory = state.agentFiles.get(`${handover.targetId}/MEMORY.md`) ?? "";
  const start = targetMemory.indexOf(handover.marker);
  const end = targetMemory.indexOf(handover.endMarker, start);
  if (start < 0 || end < start) return false;
  const block = targetMemory.slice(start, end + handover.endMarker.length);
  return createHash("sha256").update(block).digest("hex") === handover.blockDigest;
}

function dismiss({ office, state, employee, params }) {
  const { agentId, handover } = employee;
  if (employee.status !== "archived" || params.confirm !== agentId) {
    throw new Error("Archive the employee and confirm the exact profile ID before permanent dismissal.");
  }
  const currentKnowledge = knowledge(state, agentId);
  if (currentKnowledge.memory.trim() || currentKnowledge.hasChats) {
    if (!handoverRetained(state, handover) || handover.knowledgeDigest !== currentKnowledge.digest ||
      (currentKnowledge.hasChats && !handover.summarizedChats)) {
      throw new Error("Hand over the employee's current memory and summarize any prior chats before permanent dismissal.");
    }
  }

  office.employees = office.employees.filter((entry) => entry.agentId !== agentId);
  office.dismissedAgentIds = [...new Set([...(office.dismissedAgentIds ?? []), agentId])];
  state.agentRegistry.delete(agentId);
  for (const key of state.agentFiles.keys()) if (key.startsWith(`${agentId}/`)) state.agentFiles.delete(key);
  for (const map of [state.sessionSettings, state.conversationHistory]) {
    for (const key of map.keys()) if (key.startsWith(`agent:${agentId}:`)) map.delete(key);
  }
  for (const [id, job] of state.cronJobs) if (job.agentId === agentId) state.cronJobs.delete(id);
}

function applyLifecycle({ office, state, params, now, isBusy, log, checkCapacity, redact = (value) => value }) {
  const { type, agentId } = params;
  const employee = employeeFor(office, state, agentId);
  if (isProtected(office, employee)) throw new Error("Protected employees cannot change staffing assignments or lifecycle.");
  requireIdle(office, agentId, isBusy);

  if (type === "transfer") {
    transfer({ office, state, employee, params, now, isBusy, log, redact });
    return;
  }
  if (type === "reassign") {
    if (employee.status === "archived") throw new Error("Restore the employee before changing its staffing assignment.");
    const assignment = { department: roleLabel(params.department, "department"), role: roleLabel(params.role, "role") };
    const updatedEmployee = { ...employee, ...assignment };
    checkCapacity(office, updatedEmployee);
    const agent = { ...state.agentRegistry.get(agentId), role: assignment.role };
    if (employee.managed) {
      const currentHeading = specialistHeading(employee);
      if (agent.systemPrompt?.startsWith(`${currentHeading}\n\n`)) {
        assignment.onboardingGuidance = onboardingForDepartment(office, assignment.department);
        agent.systemPrompt = specialistHeading({ ...updatedEmployee, onboardingGuidance: assignment.onboardingGuidance })
          + agent.systemPrompt.slice(currentHeading.length);
      }
    }
    replaceEmployee(office, employee, assignment);
    state.agentRegistry.set(agentId, agent);
    log(type, `Reassigned ${agentId}.`);
    return;
  }
  if (type === "restore") {
    if (employee.status === "active") throw new Error("The employee is already active.");
    const renew = employee.temporary && Number.isFinite(employee.expiresAt) && employee.expiresAt <= now;
    const update = { status: "active", ...(renew ? { expiresAt: now + TEMPORARY_APPOINTMENT_MS } : {}) };
    checkCapacity(office, { ...employee, ...update });
    replaceEmployee(office, employee, update);
    log(type, renew ? `Restored ${agentId} and renewed the temporary appointment for 30 days.` : `Restored ${agentId}.`);
    return;
  }
  if (type !== "standby" && type !== "archive" && type !== "delete") throw new Error("Unknown employee lifecycle action.");
  if (hasScheduledJobs(state, agentId)) throw new Error("Resolve this employee's enabled scheduled jobs before changing its availability.");
  if (openRequests(office, agentId).length) throw new Error("Hand over outstanding HR assignments before changing the employee's availability.");
  if (type === "delete") {
    dismiss({ office, state, employee, params });
    log(type, `Permanently dismissed ${agentId}.`);
    return;
  }
  if (employee.status === "archived" || (type === "standby" && employee.status === "standby")) {
    throw new Error("The employee is already unavailable. Restore the employee to change this status.");
  }
  const status = type === "archive" ? "archived" : "standby";
  replaceEmployee(office, employee, { status });
  log(type, `${agentId} is ${status}.`);
}

module.exports = { applyLifecycle, canExpire };
