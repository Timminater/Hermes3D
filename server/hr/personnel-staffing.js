"use strict";

const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { SKILL_PROMPTS, skills } = require("./development");

const DAY = 24 * 60 * 60 * 1_000;
const MAX_CREDITS = 1_000_000;
const CORE_IDS = ["hermes", "hr-manager"];

function field(value, name, maximum, singleLine = false) {
  if (typeof value !== "string" || !value.trim() || value.length > maximum
    || (singleLine && /\p{Cc}/u.test(value.trim()))) {
    throw new Error(`Invalid ${name}.`);
  }
  return value.trim();
}

function integer(value, name, minimum, maximum) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`Invalid ${name}. Use a whole number between ${minimum} and ${maximum}.`);
  }
  return value;
}

function flag(value, name) {
  if (typeof value !== "boolean") throw new Error(`Invalid ${name}.`);
  return value;
}

function key(value) {
  return value.normalize("NFKC").trim().toLowerCase();
}

function rows(value, name, map) {
  if (!Array.isArray(value) || value.length > 100) throw new Error(`Invalid ${name}.`);
  return value.map(map);
}

function limits(value, name, includeHeadcount) {
  const entries = rows(value, `${name} limits`, (row) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`Invalid ${name} limit.`);
    const result = {
      [name]: field(row[name], name, 80, true),
      budget: integer(row.budget, `${name} budget`, 0, MAX_CREDITS),
    };
    if (includeHeadcount) result.maxStaff = integer(row.maxStaff, "department headcount", 0, 1000);
    return result;
  });
  if (new Set(entries.map((entry) => key(entry[name]))).size !== entries.length) {
    throw new Error(`Each ${name} can have only one limit.`);
  }
  return entries;
}

function canLeadDepartment(employee, department) {
  return employee?.status === "active" && !CORE_IDS.includes(employee.agentId)
    && (!employee.department || key(employee.department) === key(department));
}

function departmentForLead(office, agentId) {
  const department = office.policy.departments.find((entry) => entry.leadAgentId === agentId);
  const employee = department && office.employees.find((person) => person.agentId === agentId);
  return department && canLeadDepartment(employee, department.department) ? department.department : undefined;
}

function scopeLeadRequest(office, leadAgentId, expectedDepartment, input) {
  const scope = departmentForLead(office, leadAgentId);
  if (!scope) throw new Error("HR staffing is unavailable to this agent.");
  if (!expectedDepartment || key(scope) !== key(expectedDepartment)) {
    throw new Error("HR staffing authorization changed during this turn. Start a new chat turn.");
  }
  if (input.department !== undefined && key(field(input.department, "department", 80, true)) !== key(scope)) {
    throw new Error("A department lead can request staff only for their own department.");
  }
  const request = staffingInput(office, { ...input, department: scope });
  if (!office.policy.projects.some((entry) => entry.project === request.project)) {
    throw new Error("Select a project with an HR staffing budget.");
  }
  return request;
}

function leadRequestIdentity(request) {
  return {
    ...request, department: key(request.department), project: key(request.project), role: key(request.role),
    skills: [...request.skills].sort(),
  };
}

function departmentSettings(raw, office) {
  const entries = limits(raw, "department", true);
  const leadIds = new Set();
  for (const [index, entry] of entries.entries()) {
    const previous = office.policy?.departments?.find(({ department }) => key(department) === key(entry.department));
    const { leadAgentId = previous?.leadAgentId, onboardingGuidance = previous?.onboardingGuidance } = raw[index];
    if (leadAgentId != null) {
      if (typeof leadAgentId !== "string" || leadAgentId.length > 128 ||
        !canLeadDepartment(office.employees.find(({ agentId }) => agentId === leadAgentId), entry.department)) {
        throw new Error("Choose an active employee assigned to this department or an unassigned employee.");
      }
      if (leadIds.has(leadAgentId)) throw new Error("A department lead can request staff for only one department.");
      leadIds.add(leadAgentId);
      entry.leadAgentId = leadAgentId;
    }
    if (onboardingGuidance !== undefined) {
      if (typeof onboardingGuidance !== "string" || onboardingGuidance.length > 2_000) {
        throw new Error("Department onboarding guidance must be at most 2000 characters.");
      }
      if (onboardingGuidance.trim()) entry.onboardingGuidance = onboardingGuidance.trim();
    }
  }
  return entries;
}

function policyFrom(raw, office) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid staffing policy.");
  const protectedIds = rows(raw.protectedIds, "protected agents", (value) => {
    const id = field(value, "protected agent ID", 128, true);
    if (!CORE_IDS.includes(id) && !office.employees.some((employee) => employee.agentId === id && employee.status === "active")) {
      throw new Error("Only active agents can be newly protected.");
    }
    return id;
  });
  const idleDays = rows(raw.idleDays, "inactivity intervals", (value) => integer(value, "inactivity interval", 1, Number.MAX_SAFE_INTEGER));
  if (idleDays.length !== 5 || idleDays.some((value, index) => index > 0 && value <= idleDays[index - 1])) {
    throw new Error("Provide five strictly ascending inactivity intervals.");
  }
  return {
    autoHire: flag(raw.autoHire, "automatic hiring setting"),
    autoCoach: flag(raw.autoCoach, "automatic coaching setting"),
    protectedIds: [...new Set([...CORE_IDS, ...protectedIds])],
    departments: departmentSettings(raw.departments, office),
    projects: limits(raw.projects, "project", false),
    idleDays,
  };
}

function staffingInput(office, params) {
  const role = field(params.role, "role", 80, true);
  const departmentLabel = field(params.department, "department", 80, true);
  const projectLabel = field(params.project, "project", 80, true);
  const department = office.policy.departments.find((row) => key(row.department) === key(departmentLabel))?.department ?? departmentLabel;
  const project = office.policy.projects.find((row) => key(row.project) === key(projectLabel))?.project ?? projectLabel;
  const task = field(params.task, "task", 4_000);
  const requestedSkills = rows(params.skills, "skills", (value) => {
    const skill = field(value, "skill", 80, true);
    if (!skills.includes(skill)) throw new Error("Select a skill from the approved list.");
    return skill;
  });
  const dueAt = params.dueAt == null ? null : integer(params.dueAt, "review date", 0, 8_640_000_000_000_000);
  return {
    role, department, project, task, dueAt,
    skills: [...new Set(requestedSkills)],
    temporary: flag(params.temporary, "temporary assignment setting"),
    cost: integer(params.cost, "staffing cost", 1, MAX_CREDITS),
  };
}

function plan(office, params, now) {
  const input = staffingInput(office, params);
  if (input.dueAt !== null && input.dueAt <= now) throw new Error("The staffing review date must be in the future.");
  const planned = input.dueAt !== null;
  return {
    id: randomUUID(), ...input, status: planned ? "planned" : "pending",
    reason: planned ? "Scheduled for staffing review." : "Awaiting staffing review.",
    agentId: null, model: "",
  };
}

function checkCapacity(office, employee) {
  if (employee.status === "archived") return;
  const department = key(employee.department);
  const project = key(employee.project);
  const departmentLimit = office.policy.departments.find((row) => key(row.department) === department);
  const projectLimit = office.policy.projects.find((row) => key(row.project) === project);
  if (employee.cost > 0 && (!departmentLimit || !projectLimit)) {
    throw new Error("Configure both department and project staffing budgets first.");
  }
  const otherEmployees = office.employees.filter((other) => other.agentId !== employee.agentId && other.status !== "archived");
  if (departmentLimit) {
    const staff = otherEmployees.filter((other) => key(other.department) === department);
    if (staff.length + 1 > departmentLimit.maxStaff) throw new Error("Department headcount limit would be exceeded.");
    const credits = staff.reduce((total, other) => total + other.cost, employee.cost);
    if (credits > departmentLimit.budget) throw new Error("Department staffing budget would be exceeded.");
  }
  if (projectLimit) {
    const credits = otherEmployees.reduce((total, other) => total + (key(other.project) === project ? other.cost : 0), employee.cost);
    if (credits > projectLimit.budget) throw new Error("Project staffing budget would be exceeded.");
  }
}

function findSpecialist(office, request, state, now, isBusy) {
  const role = key(request.role);
  const department = key(request.department);
  const project = key(request.project);
  const activeUntil = Math.max(now, request.dueAt ?? now);
  const fits = office.employees.filter((employee) => {
    if (request.agentId && employee.agentId !== request.agentId) return false;
    if (employee.status !== "active" || CORE_IDS.includes(employee.agentId) || office.policy.protectedIds.includes(employee.agentId)
      || !state.agentRegistry.has(employee.agentId) || isBusy(employee.agentId)
      || office.requests.some((work) => work.agentId === employee.agentId && work.status === "running")) return false;
    const employeeDepartment = key(employee.department);
    const employeeProject = key(employee.project);
    if ((employeeDepartment && employeeDepartment !== department) || (employeeProject && employeeProject !== project)) return false;
    if (employee.temporary && (!request.temporary || employee.expiresAt <= activeUntil)) return false;
    return key(employee.role) === role && request.skills.every((skill) => employee.skills.includes(skill));
  });
  const score = (employee) => (key(employee.department) === department ? 2 : 0) + (key(employee.project) === project ? 1 : 0);
  fits.sort((left, right) => score(right) - score(left)
    || (left.lastActiveAt ?? 0) - (right.lastActiveAt ?? 0) || left.agentId.localeCompare(right.agentId));
  return fits[0];
}

function chooseModel(models, request) {
  const economy = models.find((model) => /(?:^|[-_.:/])(?:mini|nano|flash|haiku|small|lite|fast)(?:$|[-_.:/])/i.test(model));
  const reasoning = models.find((model) => /(?:^|[-_.:/])(?:reasoning|reasoner|thinking|opus|r1|o[134])(?:$|[-_.:/])/i.test(model));
  const complex = request.skills.length > 2 || request.task.length > 1_500
    || /\b(?:analy[sz]e|architecture|debug|diagnose|reasoning|onderzoek|architectuur|analyseer)\b/i.test(request.task);
  if (complex && request.cost >= 3 && reasoning) return reasoning;
  if (!complex && request.cost <= 3 && economy) return economy;
  if (!models[0]) throw new Error("No allowed model is configured for this specialist.");
  return models[0];
}

function createSpecialist(office, request, { state, home, now }) {
  let agentId;
  do {
    agentId = `hr-specialist-${randomUUID()}`;
  } while (state.agentRegistry.has(agentId) || office.dismissedAgentIds?.includes(agentId));
  const model = chooseModel(office.models, request);
  const employee = {
    agentId, name: request.role, role: request.role, department: request.department, project: request.project,
    model, status: "active", skills: [...request.skills], temporary: request.temporary,
    protected: false, busy: false, cost: request.cost, joinedAt: now, lastActiveAt: null, completed: 0, failed: 0,
    review: "Probation started.", recommendations: [], probationUntil: now + 14 * DAY,
    expiresAt: request.temporary ? now + 30 * DAY : null, canRollback: false, managed: true,
  };
  const guidance = onboardingForDepartment(office, employee.department);
  if (guidance) employee.onboardingGuidance = guidance;
  checkCapacity(office, employee);
  const boundaries = "Work only on the assigned task within the office's authorized scope. Report missing data, permissions, or dependencies.";
  state.agentRegistry.set(agentId, {
    id: agentId, name: employee.name, role: employee.role,
    workspace: path.join(home, ".hermes", `workspace-${agentId}`), systemPrompt: specialistPrompt(employee, boundaries),
    settings: { wipe: false, continuity: true, model, boundaries },
  });
  office.employees.push(employee);
  return employee;
}

function onboardingForDepartment(office, department) {
  return office.policy.departments?.find((entry) => key(entry.department) === key(department))?.onboardingGuidance || "";
}

function specialistHeading(employee) {
  const scope = `You are a specialist in the role of ${employee.role}.\n\nDepartment: ${employee.department}. Project: ${employee.project}.`;
  return employee.onboardingGuidance ? `${scope}\n\nDepartment onboarding guidance:\n${employee.onboardingGuidance}` : scope;
}

function specialistPrompt(employee, boundaries) {
  return [
    specialistHeading(employee),
    "Follow your assigned task and report the resulting work, verified evidence, and unresolved questions to HR.",
    ...employee.skills.filter((skill) => Object.hasOwn(SKILL_PROMPTS, skill)).map((skill) => SKILL_PROMPTS[skill]),
    boundaries,
  ].filter(Boolean).join("\n\n");
}

function assign(office, request, options) {
  const { state, home, now, isBusy, approved } = options;
  if (request.status !== "pending" && request.status !== "planned") throw new Error("This staffing request is no longer open.");
  const matched = findSpecialist(office, request, state, now, isBusy);
  const assignedModel = (employee) => state.agentRegistry.get(employee.agentId).settings.model || employee.model || office.models[0];
  if (request.dueAt !== null && request.dueAt > now) {
    if (approved) throw new Error("This staffing request is scheduled for a future review.");
    if (matched) {
      request.agentId = matched.agentId;
      request.model = assignedModel(matched);
      request.reason = "Matching specialist identified for future staffing review.";
    }
    return;
  }
  request.status = "pending";
  let employee = matched;
  if (!employee) {
    if (request.agentId) throw new Error("The assigned specialist is unavailable or no longer matches this work.");
    const canHire = office.policy.autoHire && request.temporary;
    if (!approved && !canHire) {
      request.reason = "No available specialist matches this work. A new hire requires approval.";
      return;
    }
    try {
      employee = createSpecialist(office, request, { state, home, now });
    } catch (error) {
      if (approved) throw error;
      request.reason = error.message;
      return;
    }
  }
  request.agentId = employee.agentId;
  request.model = assignedModel(employee);
  request.status = "running";
  request.reason = matched ? "Assigned to an available specialist." : "New specialist provisioned and assigned.";
}

module.exports = {
  policyFrom, plan, assign, checkCapacity, canLeadDepartment, departmentForLead, scopeLeadRequest,
  leadRequestIdentity, onboardingForDepartment, specialistHeading, specialistPrompt,
};
