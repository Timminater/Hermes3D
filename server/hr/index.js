"use strict";

const { createHash, randomUUID } = require("node:crypto");
const { bootstrap, snapshot, validateStoredHr } = require("./personnel-state");
const {
  policyFrom, plan, assign, checkCapacity, canLeadDepartment, departmentForLead, scopeLeadRequest, leadRequestIdentity,
} = require("./personnel-staffing");
const { applyLifecycle, canExpire } = require("./personnel-lifecycle");
const development = require("./development");

const DAY = 86_400_000;
const PERSONNEL = ["hr", "agentRegistry", "agentFiles", "sessionSettings", "conversationHistory", "cronJobs"];
const CORE = new Set(["hermes", "hr-manager"]);
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function createHr({ state, home, defaultModel, isBusy, redact, notify, dispatch, complete }) {
  const office = () => state.get().hr.get("office");
  const evaluating = new Set();
  const comparisons = new Map();
  const busy = (id) => isBusy(id) || evaluating.has(id);
  const read = () => snapshot(office(), busy, redact);
  const find = (data, id) => data.employees.find((employee) => employee.agentId === id);
  const isAvailable = (id) => find(office(), id)?.status === "active";
  const isProtected = (id) => CORE.has(id) || Boolean(find(office(), id)?.protected);

  // The adapter publishes a complete snapshot synchronously. Clone the mutable values
  // as well as the maps so a rejected change cannot leak into the live roster.
  function change(edit, { startup = false, personnel = false, fields = [] } = {}) {
    const now = Date.now();
    const keys = new Set([...(personnel ? PERSONNEL : ["hr"]), ...fields]);
    const result = state.change(keys, (draft) => {
      const data = startup ? bootstrap(draft, defaultModel, now) : structuredClone(draft.hr.get("office"));
      const log = (action, detail) => data.audit.push({ at: now, action, detail: redact(detail).slice(0, 1000) });
      const value = edit({ office: data, state: draft, now, log });
      for (const entry of data.policy.departments) {
        const { department, leadAgentId } = entry;
        if (leadAgentId && !canLeadDepartment(find(data, leadAgentId), department)) {
          delete entry.leadAgentId;
          log("lead removed", `${department} · ${leadAgentId}`);
        }
      }
      data.revision++;
      draft.hr.set("office", data);
      return value;
    });
    if (!startup) notify();
    return result;
  }

  function finishAssignment(request, result, log) {
    request.status = result.ok ? "completed" : "failed";
    request.reason = result.ok ? "Assignment completed." : redact(result.error || "Assignment interrupted. Check the task history.").slice(0, 500);
    if (result.ok && result.response) request.response = redact(result.response).slice(0, 4000);
    log(request.status, `${request.id} · ${request.agentId}`);
  }

  change(({ office: data, state: draft, log }) => {
    // Never replay potentially billable calls after a crash. A receipt can establish
    // completion even if the adapter stopped before updating the staffing record.
    for (const request of data.requests) {
      if (request.status !== "running") continue;
      const receipt = draft.runReceipts.get(request.runId);
      finishAssignment(request, { ok: receipt?.status === "completed", response: receipt?.response, error: receipt?.error }, log);
    }
    for (const receipt of data.receipts) {
      if (!receipt.trainingAgentId) continue;
      log("interrupted", `Training interrupted · ${receipt.trainingAgentId}`);
      receipt.error = "Training was interrupted. Review the profile and start a new evaluation.";
      delete receipt.trainingAgentId;
    }
  }, { startup: true });

  function review(data, now, log) {
    development.review(data, now, { models: data.models });
    data.nextReviewAt = now + 7 * DAY;
    log("review", `Reviewed ${data.employees.length} profiles and generated the weekly report.`);
  }

  function tick() {
    const now = Date.now();
    const due = (time) => Number.isFinite(time) && time <= now;
    const current = office();
    const probation = (employee) => due(employee.probationUntil);
    const expired = (employee) => employee.temporary && employee.status === "active" &&
      !employee.protected && !busy(employee.agentId) && due(employee.expiresAt) &&
      canExpire(current, state.get(), employee.agentId);
    const scheduled = (request) => request.status === "planned" && due(request.dueAt);
    if (!due(current.nextReviewAt) && !current.requests.some(scheduled) &&
      !current.employees.some((employee) => probation(employee) || expired(employee))) return;
    change(({ office: data, log }) => {
      for (const request of data.requests.filter(scheduled)) {
        request.status = "pending";
        request.reason = "Planned staffing is due. Review before dispatch.";
        log("due", request.id);
      }
      const probationEnding = data.employees.filter(probation);
      if (due(data.nextReviewAt) || probationEnding.length) review(data, now, log);
      for (const employee of probationEnding) {
        log("probation", `${employee.agentId} · ${employee.review}`);
        employee.probationUntil = null;
      }
      for (const employee of data.employees.filter(expired)) {
        employee.status = "standby";
        log("standby", `Temporary appointment ended · ${employee.agentId}`);
      }
    });
  }

  // Publish the run receipt, conversation and personnel outcome in one snapshot.
  // A client can terminate the adapter immediately after the final chat event.
  function recordOutcome(fields, applyRun, event) {
    const employee = find(office(), event.agentId);
    if (!employee || employee.activity?.recent?.some((entry) => entry.runId === event.runId)) {
      return state.change(fields, applyRun);
    }
    return change(({ office: data, state: draft, now, log }) => {
      const result = applyRun(draft);
      const person = find(data, event.agentId);
      development.record(person, event, now);
      if (!person.protected && development.shouldRollback(person)) {
        const agent = structuredClone(draft.agentRegistry.get(person.agentId));
        try {
          development.rollback({ employee: person, agent, files: draft.agentFiles, now });
          draft.agentRegistry.set(person.agentId, agent);
          log("automatic rollback", `Failure rate increased after coaching · ${person.agentId}`);
        } catch (error) {
          // A changed checkpoint must not discard the run that exposed the regression.
          log("rollback blocked", `${person.agentId} · ${error.message}`);
        }
      }
      return result;
    }, { personnel: employee.canRollback, fields });
  }

  function coachingTarget(data, draft, agentId, now) {
    const employee = find(data, agentId);
    if (!employee || employee.protected || CORE.has(agentId) || employee.status !== "active" || isBusy(agentId)) {
      throw new Error("Coaching requires an active, unprotected employee who is not working.");
    }
    for (const [key, settings] of draft.sessionSettings) {
      if (key.startsWith(`agent:${agentId}:`) && settings.model) {
        throw new Error("Clear the employee's session model overrides before coaching.");
      }
    }
    const agent = structuredClone(draft.agentRegistry.get(agentId));
    if (!agent) throw new Error("The agent no longer exists.");
    return { employee, agent, files: draft.agentFiles, now };
  }

  function activate(context, type, agentId) {
    const { office: data, state: draft, now, log } = context;
    const target = coachingTarget(data, draft, agentId, now);
    if (type === "apply" && !data.models.includes(target.employee.training?.model)) {
      throw new Error("Select an approved model and run the comparison again.");
    }
    development[type](target);
    draft.agentRegistry.set(agentId, target.agent);
    log(type, `${agentId} · model ${target.employee.model} · skills ${target.employee.skills.join(", ") || "none"}`);
  }

  async function train(params, receipt) {
    const { agentId } = params;
    const before = coachingTarget(office(), state.get(), agentId, Date.now());
    if (params.model && !office().models.includes(params.model)) throw new Error("Select an approved model.");
    if (evaluating.has(agentId)) throw new Error("A comparison is already in progress.");
    const autoCoach = office().policy.autoCoach;
    evaluating.add(agentId);
    try {
      change(({ office: data, log }) => {
        data.receipts.push({ ...receipt, trainingAgentId: agentId });
        log("evaluation started", agentId);
      });
      const result = await development.train({
        ...before, params, complete, redact, signal: AbortSignal.timeout(240_000),
      });
      change((context) => {
        const { office: data, state: draft, now, log } = context;
        const { employee } = coachingTarget(data, draft, agentId, now);
        employee.training = result;
        delete data.receipts.find((entry) => entry.key === receipt.key).trainingAgentId;
        log("evaluation", `${agentId} · ${result.passed ? "improved" : "no improvement"}`);
        if (result.passed && autoCoach && data.policy.autoCoach) activate(context, "apply", agentId);
      }, { personnel: true });
    } catch (error) {
      const message = redact(error.message || "Training failed.").slice(0, 500);
      change(({ office: data, log }) => {
        const saved = data.receipts.find((entry) => entry.key === receipt.key);
        if (saved) {
          delete saved.trainingAgentId;
          saved.error = message;
        }
        log("evaluation failed", agentId);
      });
      throw error;
    } finally {
      evaluating.delete(agentId);
      notify();
    }
  }

  function staff(context, params, receipt, leadAgentId) {
    const { office: data, state: draft, now, log } = context;
    const { type } = params;
    let request;
    if (type === "request") {
      request = plan(data, params, now);
      data.requests.push(request);
      if (leadAgentId) {
        request.requestedByLeadId = leadAgentId;
        if (request.status === "pending") request.reason = "Department lead request awaiting operator approval.";
        receipt.requestId = request.id;
        log("lead request", `${request.id} · ${leadAgentId} · ${request.department}`);
        return request;
      }
    } else {
      request = data.requests.find((item) => item.id === params.requestId);
      if (!request || !(request.status === "pending" || (type === "reject" && request.status === "planned"))) {
        throw new Error("This vacancy is no longer awaiting a decision.");
      }
    }
    receipt.requestId = request.id;
    if (type === "reject") {
      request.status = "rejected";
      request.reason = "Declined by the operator.";
    } else {
      const count = data.employees.length;
      assign(data, request, { state: draft, home, now, isBusy: busy, approved: type === "approve" });
      if (data.employees.length > count) {
        log("hire", `${request.agentId} · ${request.id} · ${request.temporary ? "temporary" : "permanent"} · ${request.department} / ${request.project} · ${request.cost} credits`);
      }
      if (request.status === "running") request.runId = `hr-dispatch:${randomUUID()}`;
    }
    log(type, `${request.id} · ${request.status}${request.agentId ? " · " + request.agentId : ""}`);
    return request;
  }

  async function execute(request, signal) {
    let result;
    try {
      result = await dispatch({ agentId: request.agentId, task: request.task, runId: request.runId, signal });
    } catch (error) {
      result = { ok: false, error: error.message || "Could not dispatch the assignment." };
    }
    change(({ office: data, log }) => {
      const current = data.requests.find((item) => item.id === request.id);
      if (current?.status === "running" && current.runId === request.runId) finishAssignment(current, result, log);
    });
  }

  function syncRoster() {
    change(({ office: data, state: draft, log }) => {
      for (const employee of data.employees) {
        const agent = draft.agentRegistry.get(employee.agentId);
        if (!agent) continue;
        employee.name = agent.name;
        if (!isStoredHrManaged(data, employee.agentId)) employee.role = agent.role || "";
      }
      log("roster", "Synchronized profile names and roles.");
    });
  }

  async function submit(params, key, signal, leadAgentId) {
    const { revision, idempotencyKey, ...action } = params;
    const hash = digest(leadAgentId ? leadRequestIdentity(action) : action);
    const previous = office().receipts.find((entry) => entry.key === key);
    if (previous) {
      if (previous.hash !== hash) throw new Error("The submission key is already associated with another HR change.");
      if (previous.error) throw new Error(previous.error);
      if (previous.trainingAgentId) {
        // A reconnect may re-submit before both provider calls have completed.
        // Join the original operation and return its outcome to both callers.
        const running = comparisons.get(key);
        if (!running) throw new Error("Training was interrupted. Refresh the office.");
        await running;
        return;
      }
      return office().requests.find((item) => item.id === previous.requestId);
    }
    if (!idempotencyKey || revision !== office().revision) throw new Error("HR records have changed. Refresh and review the current office.");
    signal?.throwIfAborted();
    const receipt = { key, hash };
    if (params.type === "train") {
      const comparison = train(params, receipt);
      comparisons.set(key, comparison);
      try { await comparison; }
      finally { comparisons.delete(key); }
      return;
    }
    const request = change((context) => {
      const { office: data, now, log } = context;
      data.receipts.push(receipt);
      switch (params.type) {
        case "policy": {
          const policy = policyFrom(params.policy, data);
          const previousPolicy = data.policy;
          data.policy = policy;
          for (const employee of data.employees) employee.protected = CORE.has(employee.agentId) || policy.protectedIds.includes(employee.agentId);
          log("policy", `Idle days ${policy.idleDays.join("/")}. Automatic temporary hiring ${policy.autoHire ? "on" : "off"}, coaching ${policy.autoCoach ? "on" : "off"}. ${policy.departments.length} departments, ${policy.projects.length} projects, ${policy.protectedIds.length} protected.`);
          for (const [collection, field] of [["departments", "department"], ["projects", "project"]]) {
            const previous = new Map(previousPolicy[collection].map((row) => [row[field], row]));
            for (const item of policy[collection]) {
              const name = item[field];
              const prior = previous.get(name);
              if (!prior || item.budget !== prior.budget || item.maxStaff !== prior.maxStaff) {
                log("budget", `${field} · ${name} · ${item.budget} credits${field === "department" ? " · " + item.maxStaff + " places" : ""}`);
              }
              if (item.leadAgentId !== prior?.leadAgentId) {
                if (prior?.leadAgentId) log("lead removed", `${name} · ${prior.leadAgentId}`);
                if (item.leadAgentId) log("lead authorized", `${name} · ${item.leadAgentId}`);
              }
              if (item.onboardingGuidance !== prior?.onboardingGuidance) log("department guidance", name);
              previous.delete(name);
            }
            for (const [name, prior] of previous) {
              log("budget", `Removed ${field} limit · ${name}`);
              if (prior.leadAgentId) log("lead removed", `${name} · ${prior.leadAgentId}`);
            }
          }
          for (const id of new Set([...policy.protectedIds, ...previousPolicy.protectedIds])) {
            const protectedNow = policy.protectedIds.includes(id);
            if (protectedNow !== previousPolicy.protectedIds.includes(id)) {
              log("protection", `${id} · ${protectedNow ? "protected" : "protection removed"}`);
            }
          }
          break;
        }
        case "review":
          review(data, now, log);
          break;
        case "request":
        case "approve":
        case "reject":
          return staff(context, params, receipt, leadAgentId);
        case "apply":
        case "rollback":
          if (busy(params.agentId)) throw new Error("The employee is busy.");
          activate(context, params.type, params.agentId);
          break;
        case "standby":
        case "archive":
        case "restore":
        case "delete":
        case "transfer":
        case "reassign":
          applyLifecycle({ ...context, params, isBusy: busy, checkCapacity, redact });
          break;
        default:
          throw new Error("Unknown HR action.");
      }
    }, { personnel: true });
    if (request?.status === "running") {
      // The assignment and its receipt are durable before the first provider call.
      // Return promptly to the panel. Tool callers wait for their own specialist.
      const done = execute(request, signal);
      if (signal) await done;
      else void done.catch((error) => console.warn("[hr] Could not persist assignment outcome:", redact(error.message)));
    }
    return request && office().requests.find((item) => item.id === request.id);
  }

  async function handle(method, params) {
    if (method === "hr.status") return read();
    if (method !== "hr.action") throw new Error("Unknown HR method.");
    const key = params?.idempotencyKey;
    if (typeof key !== "string" || !key.trim() || key.length > 128) throw new Error("Provide an HR submission key.");
    await submit(params, `operator:${key}`);
    return read();
  }

  async function request(args, signal, runId = randomUUID(), lead) {
    // Whitelist tool inputs. HR tools cannot set policy, approve or dismiss staff.
    const { role, department, project, task, skills, temporary, cost, dueAt } = args;
    const input = { role, department, project, task, skills, temporary, cost, dueAt };
    const action = { type: "request", ...(lead ? scopeLeadRequest(office(), lead.agentId, lead.department, input) : input) };
    const idempotencyKey = lead
      ? `lead:${digest([lead.agentId, runId, leadRequestIdentity(action)])}`
      : `manager:${digest([runId, action])}`;
    const item = await submit({ ...action, idempotencyKey, revision: office().revision }, idempotencyKey, signal, lead?.agentId);
    return { requestId: item.id, status: item.status, agentId: item.agentId, reason: item.reason, response: item.response };
  }

  function requestFromAgent(args, { agentId, signal, runId, hrLeadDepartment }) {
    if (!agentId || !state.get().agentRegistry.has(agentId)) throw new Error("HR staffing is unavailable to this agent.");
    return request(args, signal, runId, CORE.has(agentId) ? undefined : { agentId, department: hrLeadDepartment });
  }

  return {
    handle, request, requestFromAgent, tick, recordOutcome, syncRoster, isProtected, isAvailable,
    leadDepartment: (id) => state.get().agentRegistry.has(id) ? departmentForLead(office(), id) : undefined,
    isManaged: (id) => isStoredHrManaged(office(), id),
    isEvaluating: (id) => evaluating.has(id),
  };
}

function isStoredHrManaged(data, id) {
  if (id === "hr-manager") return true;
  if (id === "hermes" || !data) return false;
  const person = data.employees.find((employee) => employee.agentId === id);
  return Boolean(person && (person.managed || person.protected || person.temporary || person.project ||
    person.department || person.training || person.canRollback || person.status !== "active"));
}

module.exports = { createHr, validateStoredHr, isStoredHrManaged };
