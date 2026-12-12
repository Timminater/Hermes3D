import { useId, useState, type FormEvent } from "react";
import { Clock3, Plus, UserRoundCheck } from "lucide-react";
import { MAX_ORGANIZATION_LABEL, type OfficeOrganization } from "@/features/office/organization/organizationState";
import type { HrAction, HrRequest, HrSnapshot } from "./hrTypes";
import { HrBadge, HrFacts, HrField, HrSection, hrButton, hrDateTime, hrGrid, hrInput, hrMatch, hrMuted, hrName,
  hrPrimary, staffingUsage, uniqueNames } from "./hrUi";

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
      {limits && <>Department {departmentCredits}/{limits.budget} credits · {departmentStaff.length}/{limits.maxStaff} staff</>}
      {limits && projectLimits && <span className="px-1" aria-hidden="true"> / </span>}
      {projectLimits && <>Project {projectCredits}/{projectLimits.budget} credits</>}
    </p>}
    {shortage && <p className="rounded-lg border border-amber-300/25 bg-amber-300/5 p-2 text-xs leading-relaxed text-amber-100">
      Current limits may block a new hire. HR can reuse available staff. A vacancy needs an open department position and enough credits in both budgets.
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
      setError("Enter a role, department, project, task and a positive number of staffing credits.");
      return;
    }
    const dueAt = parseFutureDueDate(due);
    if (dueAt === undefined) {
      setError("Enter a future due date or clear it for immediate staffing.");
      return;
    }
    const resolvedDepartment = departments.find((name) => hrMatch(name) === hrMatch(department)) ?? department.trim();
    const resolvedProject = projects.find((name) => hrMatch(name) === hrMatch(project)) ?? project.trim();
    const action = { type: "request", role: role.trim(), department: resolvedDepartment, project: resolvedProject, task: task.trim(),
      skills: skills.filter((skill) => snapshot.skills.includes(skill)), temporary, cost: credits, dueAt } as const;
    const summary = `${action.role} in ${action.department} for ${action.project}.`;
    const detail = dueAt !== null
      ? `${summary} HR will record the future staffing need for review.`
      : `${summary} HR may run the task with an available employee. ${snapshot.policy.autoHire && temporary
        ? `An automatic temporary hire can use up to ${credits} staffing credits from both budgets if policy permits.`
        : `A new hire will wait for approval and may use ${credits} staffing credits from both budgets.`}`;
    setError("");
    confirm({ action, title: "Confirm staffing request", detail, label: "Confirm request" });
  }

  return <HrSection title="Request staff for a task">
    <form data-testid="hr-request-form" onSubmit={submit}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <HrField label="Role"><input className={hrInput} required maxLength={MAX_ORGANIZATION_LABEL} value={role}
          onChange={(event) => setRole(event.target.value)} placeholder="e.g. QA specialist" /></HrField>
        <div className={hrGrid}>
          <HrField label="Department"><input className={hrInput} required maxLength={MAX_ORGANIZATION_LABEL} list={departmentId}
            value={department} onChange={(event) => setDepartment(event.target.value)} /></HrField>
          <datalist id={departmentId}>{departments.map((name) => <option key={name} value={name} />)}</datalist>
          <HrField label="Project"><input className={hrInput} required maxLength={MAX_ORGANIZATION_LABEL} list={projectId}
            value={project} onChange={(event) => setProject(event.target.value)} /></HrField>
          <datalist id={projectId}>{projects.map((name) => <option key={name} value={name} />)}</datalist>
        </div>
        <HrField label="Task"><textarea className={hrInput} rows={3} required maxLength={4000} value={task}
          onChange={(event) => setTask(event.target.value)} placeholder="Describe the work and expected deliverable" /></HrField>
        {snapshot.skills.length > 0 && <fieldset className="flex min-w-0 flex-wrap gap-2">
          <legend className="mb-1.5 text-xs font-medium text-slate-200">Required skills</legend>
          {snapshot.skills.map((skill) => <label key={skill} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-xs">
            <input type="checkbox" className="accent-emerald-500" checked={skills.includes(skill)} onChange={(event) => {
              const checked = event.target.checked;
              setSkills((current) => checked ? [...current, skill] : current.filter((entry) => entry !== skill));
            }} />{skill}
          </label>)}
        </fieldset>}
        <div className={hrGrid}>
          <HrField label="Staffing credits"><input className={hrInput} type="number" min="1" step="1" required value={cost}
            onChange={(event) => setCost(event.target.value)} /></HrField>
          <HrField label="Future due date"><input className={hrInput} type="datetime-local" value={due}
            onChange={(event) => setDue(event.target.value)} /></HrField>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input type="checkbox" className="accent-emerald-500" checked={temporary} onChange={(event) => setTemporary(event.target.checked)} />
          Temporary hire
        </label>
        <BudgetPreview snapshot={snapshot} department={department} project={project} cost={credits} />
        {error && <p role="alert" className="text-xs text-rose-100">{error}</p>}
        <button type="submit" className={`${hrPrimary} justify-self-start`}><Plus size={14} aria-hidden="true" /> Request staff</button>
      </fieldset>
    </form>
  </HrSection>;
}

function RequestCard({ snapshot, request, confirm, busy }: {
  snapshot: HrSnapshot; request: HrRequest; confirm: HrConfirm; busy: boolean;
}) {
  const { id, role, department, project, task, cost, status, reason, dueAt, skills, agentId, model } = request;
  const employee = snapshot.employees.find((entry) => entry.agentId === agentId);
  const badge = REQUEST_STATUS[status];
  return <details data-testid={`hr-request-${id}`} className="rounded-lg border border-white/10 bg-black/10 p-2.5" open={status === "pending" || undefined}>
    <summary className="cursor-pointer text-sm font-medium text-slate-100">
      <span className="inline-flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-2 align-middle">
        <span className="min-w-0 break-words">{role}</span><HrBadge tone={badge.tone}>{badge.label}</HrBadge>
      </span>
      <span className="ml-4 block break-words text-xs font-normal text-slate-300">{department} · {project}</span>
    </summary>
    <div className="mt-3 grid gap-2.5">
      <p className="whitespace-pre-wrap break-words text-sm text-slate-100">{task}</p>
      <HrFacts items={[
        { label: "Hire credits", value: cost }, { label: "Staffing", value: request.temporary ? "Temporary" : "Permanent" },
        ...(agentId ? [{ label: "Assigned to", value: employee ? hrName(employee) : agentId }] : []),
        ...(model ? [{ label: "Model", value: model }] : []), ...(skills.length ? [{ label: "Skills", value: skills.join(", ") }] : []),
        ...(dueAt !== null ? [{ label: "Due", value: hrDateTime(dueAt) }] : []),
      ]} />
      {reason && <p className="whitespace-pre-wrap break-words text-xs text-slate-300">{reason}</p>}
      {request.response && <div className="rounded-lg border border-emerald-300/20 bg-emerald-300/5 p-2.5">
        <h4 className="text-xs font-semibold text-emerald-100">Assignment result</h4>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-100">{request.response}</p>
      </div>}
      {status === "pending" && <BudgetPreview snapshot={snapshot} department={department} project={project} cost={cost} />}
      {status === "pending" && <div className="flex flex-wrap gap-2">
        <button type="button" className={hrPrimary} disabled={busy} onClick={() => confirm({ action: { type: "approve", requestId: id },
          title: "Approve staffing", detail: `Approve hiring up to ${cost} credits from ${department} and ${project} if needed. HR will assign and run the task when staffing is available.`, label: "Confirm approval" })}>
          <UserRoundCheck size={14} aria-hidden="true" /> Approve</button>
        <button type="button" className={hrButton} disabled={busy} onClick={() => confirm({ action: { type: "reject", requestId: id },
          title: "Reject vacancy", detail: `Cancel the pending request for ${role} in ${department}.`, label: "Reject request" })}>Reject</button>
      </div>}
      {status === "planned" && <button type="button" className={`${hrButton} justify-self-start`} disabled={busy}
        onClick={() => confirm({ action: { type: "reject", requestId: id }, title: "Cancel planned work",
          detail: `Cancel the future staffing request for ${role} in ${department}.`, label: "Confirm cancellation" })}>Cancel planned work</button>}
    </div>
  </details>;
}

export function HrStaffing({ snapshot, organization, confirm, busy, requestVersion }: {
  snapshot: HrSnapshot; organization?: OfficeOrganization; confirm: HrConfirm; busy: boolean; requestVersion: number;
}) {
  const [filter, setFilter] = useState("all");
  const requests = snapshot.requests.filter((request) => filter === "all" || request.status === filter);
  return <div className="grid gap-3">
    <NewRequest key={requestVersion} snapshot={snapshot} organization={organization} confirm={confirm} busy={busy} />
    <HrSection title="Vacancies and assignments" actions={<Clock3 size={15} className="text-slate-300" aria-hidden="true" />}>
      {snapshot.requests.length > 0 && <HrField label="Filter requests"><select className={hrInput} value={filter}
        onChange={(event) => setFilter(event.target.value)}>
        <option value="all">All requests</option>
        {Object.entries(REQUEST_STATUS).map(([status, { label }]) => <option key={status} value={status}>{label}</option>)}
      </select></HrField>}
      {requests.length ? requests.map((request) => <RequestCard key={request.id} snapshot={snapshot} request={request} confirm={confirm} busy={busy} />)
        : <p className={hrMuted}>{filter === "all" ? "No staffing requests yet." : "No requests with this status."}</p>}
    </HrSection>
  </div>;
}
