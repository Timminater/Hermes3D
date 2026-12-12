import { useId, useState, type FormEvent } from "react";
import { t } from "@/i18n";
import { Clock3, MessageSquare, Plus, UserRoundCheck } from "lucide-react";
import { MAX_ORGANIZATION_LABEL, type OfficeOrganization } from "@/features/office/organization/organizationState";
import { localizeStaffingReason } from "./hrMessages";
import type { HrAction, HrRequest, HrSnapshot } from "./hrTypes";
import { HrBadge, HrFacts, HrField, HrSection, hrButton, hrDateTime, hrGrid, hrInput, hrMatch, hrMuted, hrName,
  hrNumber, hrPrimary, staffingUsage, uniqueNames } from "./hrUi";

export type HrConfirmation = { action: HrAction; title: string; detail: string; label: string; destructive?: boolean };
export type HrConfirm = (confirmation: HrConfirmation) => void;
export const REQUEST_STATUS = {
  pending: { label: "Awaiting approval", tone: "waiting" }, running: { label: "In progress", tone: "good" },
  completed: { label: "Completed", tone: "good" }, failed: { label: "Failed", tone: "bad" },
  rejected: { label: "Rejected", tone: "bad" }, planned: { label: "Planned", tone: "neutral" },
} as const;

function parseFutureDueDate(due: string) {
  if (!due) return null;
  const parsed = Date.parse(due);
  return parsed > Date.now() ? parsed : undefined;
}

function BudgetPreview({ snapshot, department, project, cost }: { snapshot: HrSnapshot; department: string; project: string; cost: number }) {
  const { limits, projectLimits, departmentStaff, departmentCredits, projectCredits } = staffingUsage(snapshot, department, project);
  const shortage = !limits || !projectLimits || departmentStaff.length >= limits.maxStaff
    || cost > limits.budget - departmentCredits || cost > projectLimits.budget - projectCredits;
  if (!department.trim() || !project.trim()) return null;
  return <div className="grid gap-1.5">
    {(limits || projectLimits) && <p className={hrMuted}>
      {limits && t("Department {used}/{budget} credits · {staff}/{limit} staff", {
        used: hrNumber(departmentCredits), budget: hrNumber(limits.budget), staff: hrNumber(departmentStaff.length), limit: hrNumber(limits.maxStaff),
      })}
      {limits && projectLimits && <span className="px-1" aria-hidden="true"> / </span>}
      {projectLimits && t("Project {used}/{budget} credits", { used: hrNumber(projectCredits), budget: hrNumber(projectLimits.budget) })}
    </p>}
    {shortage && <p className="rounded-lg border border-amber-300/25 bg-amber-300/5 p-2 text-xs leading-relaxed text-amber-100">
      {t("Current limits may block a new hire. HR can reuse available staff. A vacancy needs an open department position and enough credits in both budgets.")}
    </p>}
  </div>;
}

function NewRequest({ snapshot, organization, confirm, busy }: {
  snapshot: HrSnapshot; organization?: OfficeOrganization; confirm: HrConfirm; busy: boolean;
}) {
  const [role, setRole] = useState("");
  const [department, setDepartment] = useState("");
  const [project, setProject] = useState("");
  const [task, setTask] = useState("");
  const [skills, setSkills] = useState<string[]>([]);
  const [temporary, setTemporary] = useState(false);
  const [cost, setCost] = useState("1");
  const [due, setDue] = useState("");
  const [error, setError] = useState("");
  const departmentId = useId();
  const projectId = useId();
  const departments = uniqueNames([
    ...(organization?.departments.map(({ name }) => name) ?? []), ...snapshot.policy.departments.map((entry) => entry.department),
    ...snapshot.employees.map((employee) => employee.department),
  ]);
  const projects = uniqueNames([...snapshot.policy.projects.map((entry) => entry.project), ...snapshot.employees.map((employee) => employee.project)]);
  const credits = Number(cost);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!role.trim() || !department.trim() || !project.trim() || !task.trim() || !Number.isSafeInteger(credits) || credits <= 0) {
      setError(t("Enter a role, department, project, task and a positive number of staffing credits."));
      return;
    }
    const dueAt = parseFutureDueDate(due);
    if (dueAt === undefined) {
      setError(t("Enter a future due date or clear it for immediate staffing."));
      return;
    }
    const resolvedDepartment = departments.find((name) => hrMatch(name) === hrMatch(department)) ?? department.trim();
    const resolvedProject = projects.find((name) => hrMatch(name) === hrMatch(project)) ?? project.trim();
    const action = { type: "request", role: role.trim(), department: resolvedDepartment, project: resolvedProject, task: task.trim(),
      skills: skills.filter((skill) => snapshot.skills.includes(skill)), temporary, cost: credits, dueAt } as const;
    const summary = t("{role} in {department} for {project}.", action);
    const detail = dueAt !== null
      ? `${summary} ${t("HR will record the future staffing need for review.")}`
      : `${summary} ${t("HR may run the task with an available employee.")} ${snapshot.policy.autoHire && temporary
        ? t("An automatic temporary hire can use up to {credits} staffing credits from both budgets if policy permits.", { credits: hrNumber(credits) })
        : t("A new hire will wait for approval and may use {credits} staffing credits from both budgets.", { credits: hrNumber(credits) })}`;
    setError("");
    confirm({ action, title: t("Confirm staffing request"), detail, label: t("Confirm request") });
  }

  return <HrSection title={t("Request staff for a task")}>
    <form data-testid="hr-request-form" onSubmit={submit}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <HrField label={t("Role")}><input className={hrInput} required maxLength={MAX_ORGANIZATION_LABEL} value={role}
          onChange={(event) => setRole(event.target.value)} placeholder={t("e.g. QA specialist")} /></HrField>
        <div className={hrGrid}>
          <HrField label={t("Department")}><input className={hrInput} required maxLength={MAX_ORGANIZATION_LABEL} list={departmentId}
            value={department} onChange={(event) => setDepartment(event.target.value)} /></HrField>
          <datalist id={departmentId}>{departments.map((name) => <option key={name} value={name} />)}</datalist>
          <HrField label={t("Project")}><input className={hrInput} required maxLength={MAX_ORGANIZATION_LABEL} list={projectId}
            value={project} onChange={(event) => setProject(event.target.value)} /></HrField>
          <datalist id={projectId}>{projects.map((name) => <option key={name} value={name} />)}</datalist>
        </div>
        <HrField label={t("Task")}><textarea className={hrInput} rows={3} required maxLength={4000} value={task}
          onChange={(event) => setTask(event.target.value)} placeholder={t("Describe the work and expected deliverable")} /></HrField>
        {snapshot.skills.length > 0 && <fieldset className="flex min-w-0 flex-wrap gap-2">
          <legend className="mb-1.5 text-xs font-medium text-slate-200">{t("Required skills")}</legend>
          {snapshot.skills.map((skill) => <label key={skill} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-xs">
            <input type="checkbox" className="accent-emerald-500" checked={skills.includes(skill)} onChange={(event) => {
              const checked = event.target.checked;
              setSkills((current) => checked ? [...current, skill] : current.filter((entry) => entry !== skill));
            }} />{skill}
          </label>)}
        </fieldset>}
        <div className={hrGrid}>
          <HrField label={t("Staffing credits")}><input className={hrInput} type="number" min="1" step="1" required value={cost}
            onChange={(event) => setCost(event.target.value)} /></HrField>
          <HrField label={t("Future due date")}><input className={hrInput} type="datetime-local" value={due}
            onChange={(event) => setDue(event.target.value)} /></HrField>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input type="checkbox" className="accent-emerald-500" checked={temporary} onChange={(event) => setTemporary(event.target.checked)} />
          {t("Temporary hire")}
        </label>
        <BudgetPreview snapshot={snapshot} department={department} project={project} cost={credits} />
        {error && <p role="alert" className="text-xs text-rose-100">{error}</p>}
        <button type="submit" className={`${hrPrimary} justify-self-start`}><Plus size={14} aria-hidden="true" />{" "}{t("Request staff")}</button>
      </fieldset>
    </form>
  </HrSection>;
}

function RequestCard({ snapshot, request, confirm, busy }: {
  snapshot: HrSnapshot; request: HrRequest; confirm: HrConfirm; busy: boolean;
}) {
  const { id, role, department, project, task, cost, status, reason, dueAt, skills, agentId, model, requestedByLeadId } = request;
  const employee = snapshot.employees.find((entry) => entry.agentId === agentId);
  const requester = snapshot.employees.find((entry) => entry.agentId === requestedByLeadId);
  const badge = REQUEST_STATUS[status];
  return <details data-testid={`hr-request-${id}`} className="rounded-lg border border-white/10 bg-black/10 p-2.5" open={status === "pending" || undefined}>
    <summary className="cursor-pointer text-sm font-medium text-slate-100">
      <span className="inline-flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-2 align-middle">
        <span className="min-w-0 break-words">{role}</span><HrBadge tone={badge.tone}>{t(badge.label)}</HrBadge>
      </span>
      <span className="ml-4 block break-words text-xs font-normal text-slate-300">{department} · {project}</span>
    </summary>
    <div className="mt-3 grid gap-2.5">
      <p className="whitespace-pre-wrap break-words text-sm text-slate-100">{task}</p>
      <HrFacts items={[
        { label: t("Hire credits"), value: hrNumber(cost) }, { label: t("Staffing"), value: request.temporary ? t("Temporary") : t("Permanent") },
        ...(requestedByLeadId ? [{ label: t("Requesting department lead"), value: requester ? hrName(requester) : requestedByLeadId }] : []),
        ...(agentId ? [{ label: t("Assigned to"), value: employee ? hrName(employee) : agentId }] : []),
        ...(model ? [{ label: t("Model"), value: model }] : []), ...(skills.length ? [{ label: t("Skills"), value: skills.join(", ") }] : []),
        ...(dueAt !== null ? [{ label: t("Due"), value: hrDateTime(dueAt) }] : []),
      ]} />
      {reason && <p className="whitespace-pre-wrap break-words text-xs text-slate-300">{localizeStaffingReason(reason)}</p>}
      {request.response && <div className="rounded-lg border border-emerald-300/20 bg-emerald-300/5 p-2.5">
        <h4 className="text-xs font-semibold text-emerald-100">{t("Assignment result")}</h4>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-100">{request.response}</p>
      </div>}
      {status === "pending" && <BudgetPreview snapshot={snapshot} department={department} project={project} cost={cost} />}
      {status === "pending" && <div className="flex flex-wrap gap-2">
        <button type="button" className={hrPrimary} disabled={busy} onClick={() => confirm({ action: { type: "approve", requestId: id },
          title: t("Approve staffing"), detail: t("Approve hiring up to {credits} credits from {department} and {project} if needed. HR will assign and run the task when staffing is available.", {
            credits: hrNumber(cost), department, project,
          }), label: t("Confirm approval") })}>
          <UserRoundCheck size={14} aria-hidden="true" />{" "}{t("Approve")}</button>
        <button type="button" className={hrButton} disabled={busy} onClick={() => confirm({ action: { type: "reject", requestId: id },
          title: t("Reject vacancy"), detail: t("Cancel the pending request for {role} in {department}.", { role, department }),
          label: t("Reject request") })}>{t("Reject")}</button>
      </div>}
      {status === "planned" && <button type="button" className={`${hrButton} justify-self-start`} disabled={busy}
        onClick={() => confirm({ action: { type: "reject", requestId: id }, title: t("Cancel planned work"),
          detail: t("Cancel the future staffing request for {role} in {department}.", { role, department }),
          label: t("Confirm cancellation") })}>{t("Cancel planned work")}</button>}
    </div>
  </details>;
}

export function HrStaffing({ snapshot, organization, confirm, busy, requestVersion, onOpenLeadChat }: {
  snapshot: HrSnapshot; organization?: OfficeOrganization; confirm: HrConfirm; busy: boolean; requestVersion: number;
  onOpenLeadChat?: (agentId: string) => void;
}) {
  const [filter, setFilter] = useState("all");
  const requests = snapshot.requests.filter((request) => filter === "all" || request.status === filter);
  const leads = snapshot.policy.departments.flatMap(({ department, leadAgentId }) => {
    const employee = leadAgentId && snapshot.employees.find((entry) => entry.agentId === leadAgentId && entry.status === "active");
    return employee ? [{ department, employee }] : [];
  });
  return <div className="grid gap-3">
    {onOpenLeadChat && leads.length > 0 && <HrSection title={t("Request through a department lead")}>
      <p className={hrMuted}>{t("In the lead’s chat, give the role, task, project, staffing credits and whether the appointment is temporary or permanent. Review the submitted request below.")}</p>
      {leads.map(({ department, employee }) => <div key={employee.agentId}
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/10 p-2.5">
        <span className="min-w-0 break-words text-xs text-slate-200">{department} · {hrName(employee)}</span>
        <button type="button" className={hrButton} onClick={() => onOpenLeadChat(employee.agentId)}>
          <MessageSquare size={14} aria-hidden="true" />{t("Chat with {name}", { name: hrName(employee) })}
        </button>
      </div>)}
    </HrSection>}
    <NewRequest key={requestVersion} snapshot={snapshot} organization={organization} confirm={confirm} busy={busy} />
    <HrSection title={t("Vacancies and assignments")} actions={<Clock3 size={15} className="text-slate-300" aria-hidden="true" />}>
      {snapshot.requests.length > 0 && <HrField label={t("Filter requests")}><select className={hrInput} value={filter}
        onChange={(event) => setFilter(event.target.value)}>
        <option value="all">{t("All requests")}</option>
        {Object.entries(REQUEST_STATUS).map(([status, { label }]) => <option key={status} value={status}>{t(label)}</option>)}
      </select></HrField>}
      {requests.length ? requests.map((request) => <RequestCard key={request.id} snapshot={snapshot} request={request} confirm={confirm} busy={busy} />)
        : <p className={hrMuted}>{filter === "all" ? t("No staffing requests yet.") : t("No requests with this status.")}</p>}
    </HrSection>
  </div>;
}
