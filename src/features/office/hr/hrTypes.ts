export type HrTraining = {
  instructions: string;
  skill: string;
  model: string;
  before: string;
  after: string;
  passed: boolean;
  applied: boolean;
};

export type HrEmployee = {
  agentId: string;
  name: string;
  role: string;
  department: string;
  project: string;
  model: string;
  status: "active" | "standby" | "archived";
  skills: string[];
  temporary: boolean;
  protected: boolean;
  busy: boolean;
  cost: number;
  joinedAt: number;
  lastActiveAt: number | null;
  completed: number;
  failed: number;
  review: string;
  recommendations: string[];
  probationUntil: number | null;
  expiresAt: number | null;
  training?: HrTraining;
  canRollback: boolean;
};

export type HrRequestInput = {
  role: string;
  department: string;
  project: string;
  task: string;
  skills: string[];
  temporary: boolean;
  cost: number;
  dueAt?: number | null;
};

export type HrRequest = HrRequestInput & {
  id: string;
  dueAt: number | null;
  status: "pending" | "running" | "completed" | "failed" | "rejected" | "planned";
  reason: string;
  agentId: string | null;
  model: string;
  response?: string;
  requestedByLeadId?: string;
};

export type HrDepartment = {
  department: string;
  maxStaff: number;
  budget: number;
  leadAgentId?: string | null;
  onboardingGuidance?: string;
};
export type HrProject = { project: string; budget: number };
export type HrPolicy = {
  autoHire: boolean;
  autoCoach: boolean;
  protectedIds: string[];
  departments: HrDepartment[];
  projects: HrProject[];
  idleDays: number[];
};

export type HrSnapshot = {
  revision: number;
  departmentStaffing?: boolean;
  models: string[];
  skills: string[];
  policy: HrPolicy;
  employees: HrEmployee[];
  dismissedAgentIds?: string[];
  requests: HrRequest[];
  reports: { at: number; text: string }[];
  audit: { at: number; action: string; detail: string }[];
};

export type HrAction =
  | { type: "policy"; policy: HrPolicy }
  | ({ type: "request" } & HrRequestInput)
  | { type: "approve" | "reject"; requestId: string }
  | { type: "review" }
  | { type: "standby" | "archive" | "restore" | "rollback" | "apply"; agentId: string }
  | { type: "delete"; agentId: string; confirm: string }
  | { type: "transfer"; agentId: string; targetId: string; notes: string }
  | { type: "reassign"; agentId: string; department: string; role: string }
  | { type: "train"; agentId: string; instructions: string; skill: string; model: string; task: string; expected: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isString = (value: unknown) => typeof value === "string";
const isBoolean = (value: unknown) => typeof value === "boolean";
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isDate = (value: unknown) => isCount(value) && value <= 8.64e15;
const isNullableDate = (value: unknown) => value === null || isDate(value);
const list = (value: unknown, validate: (entry: unknown) => boolean) => Array.isArray(value) && value.every(validate);
const fields = (value: Record<string, unknown>, names: string[], validate: (entry: unknown) => boolean) =>
  names.every((name) => validate(value[name]));

function isPolicy(value: unknown): value is HrPolicy {
  return isRecord(value) && fields(value, ["autoHire", "autoCoach"], isBoolean)
    && list(value.protectedIds, isString) && list(value.idleDays, isCount)
    && list(value.departments, (entry) => isRecord(entry) && isString(entry.department) && isCount(entry.maxStaff) && isCount(entry.budget)
      && (entry.leadAgentId == null || isString(entry.leadAgentId))
      && (entry.onboardingGuidance === undefined || isString(entry.onboardingGuidance)))
    && list(value.projects, (entry) => isRecord(entry) && isString(entry.project) && isCount(entry.budget));
}

function isTraining(value: unknown): value is HrTraining {
  return isRecord(value) && fields(value, ["instructions", "skill", "model", "before", "after"], isString)
    && fields(value, ["passed", "applied"], isBoolean);
}

function isEmployee(value: unknown): value is HrEmployee {
  return isRecord(value)
    && typeof value.agentId === "string" && Boolean(value.agentId)
    && fields(value, ["name", "role", "department", "project", "model", "review"], isString)
    && (value.status === "active" || value.status === "standby" || value.status === "archived")
    && fields(value, ["temporary", "protected", "busy", "canRollback"], isBoolean)
    && fields(value, ["cost", "completed", "failed"], isCount)
    && isDate(value.joinedAt) && fields(value, ["lastActiveAt", "probationUntil", "expiresAt"], isNullableDate)
    && list(value.skills, isString) && list(value.recommendations, isString)
    && (value.training === undefined || isTraining(value.training));
}

function isRequest(value: unknown): value is HrRequest {
  return isRecord(value)
    && typeof value.id === "string" && Boolean(value.id)
    && fields(value, ["role", "department", "project", "task", "reason", "model"], isString)
    && (value.response === undefined || isString(value.response))
    && (value.requestedByLeadId === undefined || isString(value.requestedByLeadId))
    && (value.agentId === null || isString(value.agentId)) && isCount(value.cost) && isBoolean(value.temporary)
    && isNullableDate(value.dueAt) && list(value.skills, isString)
    && typeof value.status === "string" && ["pending", "running", "completed", "failed", "rejected", "planned"].includes(value.status);
}

export function isHrSnapshot(value: unknown): value is HrSnapshot {
  return isRecord(value) && isCount(value.revision) && isPolicy(value.policy)
    && (value.departmentStaffing === undefined || isBoolean(value.departmentStaffing))
    && list(value.models, isString) && list(value.skills, isString)
    && list(value.employees, isEmployee) && list(value.requests, isRequest)
    && (value.dismissedAgentIds === undefined || list(value.dismissedAgentIds, isString))
    && list(value.reports, (entry) => isRecord(entry) && isDate(entry.at) && isString(entry.text))
    && list(value.audit, (entry) => isRecord(entry) && isDate(entry.at) && fields(entry, ["action", "detail"], isString));
}
