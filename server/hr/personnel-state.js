"use strict";

const { skills, validateTraining } = require("./development");

const DEFAULT_IDLE_DAYS = [7, 14, 30, 60, 90];
const PERMANENT_PROFILES = ["hermes", "hr-manager"];
const EMPLOYEE_STATUSES = new Set(["active", "standby", "archived"]);
const REQUEST_STATUSES = new Set(["pending", "running", "completed", "failed", "rejected", "planned"]);

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const string = (value) => typeof value === "string";
const name = (value) => string(value) && value.trim().length > 0;
const flag = (value) => typeof value === "boolean";
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const date = (value) => count(value) && value <= 8.64e15;
const nullableDate = (value) => value === null || date(value);
const list = (value, valid) => Array.isArray(value) && value.every(valid);
const strings = (value) => list(value, string);
const optional = (value, valid) => value === undefined || valid(value);
const fields = (value, keys, valid) => keys.every((key) => optional(value[key], valid));
const unique = (values) => new Set(values).size === values.length;
const normalized = (value) => value.normalize("NFKC").trim().toLowerCase();
const text = (value) => string(value) ? value : "";

function records(value, valid, identity) {
  return list(value, valid) && (!identity || unique(value.map(identity)));
}

function policyValid(value) {
  return record(value)
    && fields(value, ["autoHire", "autoCoach"], flag)
    && optional(value.protectedIds, (ids) => list(ids, name) && unique(ids))
    && optional(value.idleDays, (days) => list(days, count) && days.length === DEFAULT_IDLE_DAYS.length
      && days.every((daysIdle, index) => daysIdle > (days[index - 1] ?? 0)))
    && optional(value.departments, (departments) => records(departments, (item) => record(item)
      && name(item.department) && count(item.maxStaff) && count(item.budget)
      && optional(item.leadAgentId, name) && optional(item.onboardingGuidance, (guidance) => string(guidance) && guidance.length <= 2_000),
    (item) => normalized(item.department)) && unique(departments.flatMap((item) => item.leadAgentId ? [item.leadAgentId] : [])))
    && optional(value.projects, (projects) => records(projects, (item) => record(item)
      && name(item.project) && count(item.budget), (item) => normalized(item.project)));
}

function validActivity(activity) {
  return record(activity) && Number.isFinite(activity.durationTotalMs) && activity.durationTotalMs >= 0
    && count(activity.durationCount)
    && list(activity.recent, (run) => record(run) && date(run.at) && name(run.runId) && flag(run.ok)
      && flag(run.relevant) && string(run.model) && fields(run, ["error", "key"], string))
    && optional(activity.daily, (daily) => record(daily) && Object.entries(daily).every(([day, runs]) =>
      /^\d+$/.test(day) && record(runs) && count(runs.completed) && count(runs.failed)));
}

function employeeValid(value) {
  return record(value) && name(value.agentId) && EMPLOYEE_STATUSES.has(value.status)
    && fields(value, ["name", "role", "department", "project", "model", "review"], string)
    && optional(value.onboardingGuidance, string)
    && fields(value, ["skills", "recommendations"], strings)
    && fields(value, ["temporary", "protected", "busy", "canRollback"], flag)
    && fields(value, ["cost", "completed", "failed"], count)
    && optional(value.joinedAt, date)
    && fields(value, ["lastActiveAt", "probationUntil", "expiresAt"], nullableDate)
    && optional(value.activity, validActivity)
    && validateTraining(value.training) && validateTraining(value.appliedTraining)
    && (!value.canRollback || value.appliedTraining?.applied === true);
}

function requestValid(value) {
  return record(value) && name(value.id) && REQUEST_STATUSES.has(value.status)
    && ["role", "department", "project", "task"].every((key) => name(value[key]))
    && count(value.cost) && value.cost > 0 && fields(value, ["model", "reason", "response"], string)
    && optional(value.requestedByLeadId, name)
    && optional(value.skills, strings) && optional(value.temporary, flag)
    && optional(value.dueAt, nullableDate) && optional(value.agentId, (id) => id === null || name(id));
}

function validateStoredHr(value, key) {
  return key === "office" && record(value) && count(value.revision) && policyValid(value.policy)
    && records(value.employees, employeeValid, (employee) => employee.agentId)
    && records(value.requests, requestValid, (request) => request.id)
    && list(value.reports, (report) => record(report) && date(report.at) && string(report.text))
    && list(value.audit, (entry) => record(entry) && date(entry.at) && string(entry.action) && string(entry.detail))
    && fields(value, ["models", "skills"], strings)
    && optional(value.dismissedAgentIds, (ids) => list(ids, name) && unique(ids))
    && optional(value.nextReviewAt, date)
    && optional(value.receipts, (receipts) => records(receipts, (receipt) => record(receipt) && name(receipt.key)
      && name(receipt.hash) && fields(receipt, ["requestId", "trainingAgentId", "error"], string), (receipt) => receipt.key));
}

function employeeDefaults(agentId, now) {
  return {
    agentId, name: agentId, role: "", department: "", project: "", model: "", status: "active",
    skills: [], temporary: false, protected: false, busy: false, cost: 0, joinedAt: now,
    lastActiveAt: null, completed: 0, failed: 0, review: "", recommendations: [],
    probationUntil: null, expiresAt: null, canRollback: false,
  };
}

function bootstrap(state, defaultModel, now) {
  const stored = state.hr.get("office");
  // State transactions clone the map and share its existing records until the edit commits.
  const office = stored ? structuredClone(stored) : {
    revision: 0, policy: {}, employees: [], requests: [], reports: [], audit: [],
  };
  office.models = [...new Set([defaultModel, ...(process.env.HERMES_ADAPTER_HR_MODELS || "").split(",")]
    .map((model) => text(model).trim()).filter(Boolean))];
  office.skills = [...skills];
  office.receipts ??= [];
  office.nextReviewAt ??= now;
  office.policy = {
    autoHire: false, autoCoach: false, departments: [], projects: [], idleDays: [...DEFAULT_IDLE_DAYS],
    ...office.policy,
    protectedIds: [...new Set([...PERMANENT_PROFILES, ...(office.policy.protectedIds ?? [])])],
  };
  const protectedIds = new Set(office.policy.protectedIds);
  const roster = state.agentRegistry;
  const priorEmployees = new Map(office.employees.map((employee) => [employee.agentId, employee]));
  office.dismissedAgentIds = [...new Set([...(office.dismissedAgentIds ?? []), ...priorEmployees.keys()])]
    .filter((agentId) => !roster.has(agentId) && !PERMANENT_PROFILES.includes(agentId));
  office.employees = Array.from(roster, ([agentId, agent]) => {
    const prior = priorEmployees.get(agentId);
    const employee = { ...employeeDefaults(agentId, now), ...prior };
    const managed = prior && (prior.department || prior.project || prior.cost || prior.training
      || prior.canRollback || prior.status !== "active");
    employee.name = text(agent.name).trim() || employee.name;
    employee.role = managed ? employee.role || text(agent.role) : text(agent.role);
    employee.model = text(agent.settings?.model) || text(defaultModel);
    employee.protected = protectedIds.has(agentId);
    employee.busy = false;
    if (PERMANENT_PROFILES.includes(agentId)) employee.status = "active";
    if (agentId === "hr-manager") {
      employee.role = "HR Manager";
      employee.department = "Human Resources";
    }
    return employee;
  });
  return office;
}

function snapshot(office, isBusy, redact) {
  const clean = (value) => redact(text(value));
  const protectedIds = [...new Set([...PERMANENT_PROFILES, ...office.policy.protectedIds])];
  const protectedSet = new Set(protectedIds);
  return {
    revision: office.revision,
    departmentStaffing: true,
    models: office.models.map(clean),
    skills: [...office.skills],
    policy: {
      autoHire: office.policy.autoHire,
      autoCoach: office.policy.autoCoach,
      protectedIds,
      departments: office.policy.departments.map(({ department, maxStaff, budget, leadAgentId, onboardingGuidance }) => ({
        department: clean(department), maxStaff, budget,
        ...(leadAgentId ? { leadAgentId } : {}),
        ...(onboardingGuidance ? { onboardingGuidance: clean(onboardingGuidance) } : {}),
      })),
      projects: office.policy.projects.map(({ project, budget }) => ({ project: clean(project), budget })),
      idleDays: [...office.policy.idleDays],
    },
    employees: office.employees.map((employee) => ({
      agentId: employee.agentId,
      name: clean(employee.name),
      role: clean(employee.role),
      department: clean(employee.department),
      project: clean(employee.project),
      model: clean(employee.model),
      status: employee.status,
      skills: [...(employee.skills ?? [])],
      temporary: employee.temporary ?? false,
      protected: protectedSet.has(employee.agentId),
      busy: Boolean(isBusy(employee.agentId)),
      cost: employee.cost ?? 0,
      joinedAt: employee.joinedAt,
      lastActiveAt: employee.lastActiveAt ?? null,
      completed: employee.completed ?? 0,
      failed: employee.failed ?? 0,
      review: clean(employee.review),
      recommendations: (employee.recommendations ?? []).map(clean),
      probationUntil: employee.probationUntil ?? null,
      expiresAt: employee.expiresAt ?? null,
      ...(employee.training ? { training: {
        instructions: clean(employee.training.instructions),
        skill: employee.training.skill,
        model: clean(employee.training.model),
        before: clean(employee.training.before),
        after: clean(employee.training.after),
        passed: employee.training.passed,
        applied: employee.training.applied,
      } } : {}),
      canRollback: employee.canRollback ?? false,
    })),
    dismissedAgentIds: [...office.dismissedAgentIds],
    requests: office.requests.map((request) => ({
      id: request.id,
      role: clean(request.role),
      department: clean(request.department),
      project: clean(request.project),
      task: clean(request.task),
      skills: [...(request.skills ?? [])],
      temporary: request.temporary ?? false,
      cost: request.cost,
      dueAt: request.dueAt ?? null,
      status: request.status,
      reason: clean(request.reason),
      agentId: request.agentId ?? null,
      model: clean(request.model),
      ...(request.requestedByLeadId ? { requestedByLeadId: request.requestedByLeadId } : {}),
      ...(typeof request.response === "string" && request.response ? { response: clean(request.response) } : {}),
    })),
    reports: office.reports.map(({ at, text }) => ({ at, text: clean(text) })),
    audit: office.audit.map(({ at, action, detail }) => ({ at, action: clean(action), detail: clean(detail) })),
  };
}

module.exports = { bootstrap, snapshot, validateStoredHr };
