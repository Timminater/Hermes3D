import { useId, useState, type FormEvent } from "react";
import { Archive, FlaskConical, ShieldCheck } from "lucide-react";
import { getOrganizationMember, MAX_ORGANIZATION_LABEL, type OfficeOrganization } from "@/features/office/organization/organizationState";
import type { HrConfirm } from "./HrStaffing";
import type { HrAction, HrEmployee, HrSnapshot } from "./hrTypes";
import { HrBadge, HrFacts, HrField, HrSection, hrButton, hrDanger, hrDate, hrGrid, hrInput, hrMuted, hrName,
  hrPrimary, isProtectedEmployee, uniqueNames } from "./hrUi";

function EmployeeStatus({ employee }: { employee: HrEmployee }) {
  const { status, busy } = employee;
  if (status === "active") return <HrBadge tone={busy ? "waiting" : "good"}>{busy ? "Busy" : isProtectedEmployee(employee) ? "Active" : "Available"}</HrBadge>;
  return <HrBadge>{status === "standby" ? "On standby" : "Archived"}</HrBadge>;
}

function Dossier({ employee }: { employee: HrEmployee }) {
  const { name, agentId, role, department, project, model, temporary,
    cost, joinedAt, lastActiveAt, completed, failed, probationUntil, expiresAt, skills, review, recommendations } = employee;
  return <HrSection title="Employee dossier">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="break-words text-base font-semibold text-slate-50">{name || agentId}</p>
        <p className="break-words text-xs text-slate-300">{[role, department, project].filter(Boolean).join(" · ") || "Unassigned"}</p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <EmployeeStatus employee={employee} />
        {isProtectedEmployee(employee) && <HrBadge tone="good"><ShieldCheck size={12} aria-hidden="true" /> Protected</HrBadge>}
        {temporary && <HrBadge>Temporary</HrBadge>}
      </div>
    </div>
    <HrFacts items={[
      { label: "Profile ID", value: agentId }, { label: "Model", value: model || "Gateway default" },
      { label: "Staffing credits", value: cost }, { label: "Joined", value: hrDate(joinedAt) },
      { label: "Last active", value: lastActiveAt === null ? "No activity recorded" : hrDate(lastActiveAt) },
      { label: "Completed tasks", value: completed }, { label: "Failed tasks", value: failed },
      ...(probationUntil !== null ? [{ label: "Probation until", value: hrDate(probationUntil) }] : []),
      ...(expiresAt !== null ? [{ label: "Temporary through", value: hrDate(expiresAt) }] : []),
    ]} />
    {skills.length > 0 && <div className="flex flex-wrap gap-1.5">{skills.map((skill) => <HrBadge key={skill}>{skill}</HrBadge>)}</div>}
    <div className="grid gap-1.5 border-t border-white/10 pt-2.5">
      <h4 className="text-xs font-semibold text-slate-100">Performance review</h4>
      <p className="whitespace-pre-wrap break-words text-xs text-slate-300">{review || "No performance review yet."}</p>
      {recommendations.length > 0 && <ul className="grid list-disc gap-1 pl-4 text-xs leading-relaxed text-slate-200">
        {recommendations.map((recommendation, index) => <li key={`${index}:${recommendation}`} className="break-words">{recommendation}</li>)}
      </ul>}
    </div>
  </HrSection>;
}

function Coaching({ snapshot, employee, busy, confirm }: { snapshot: HrSnapshot; employee: HrEmployee; busy: boolean; confirm: HrConfirm }) {
  const [instructions, setInstructions] = useState("");
  const [model, setModel] = useState("");
  const [skill, setSkill] = useState("");
  const [task, setTask] = useState("");
  const [expected, setExpected] = useState("");
  const [error, setError] = useState("");
  const { agentId, training } = employee;
  const protectedAgent = isProtectedEmployee(employee);
  const editable = employee.status === "active" && !employee.busy && !protectedAgent;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || busy) return;
    if (!task.trim() || !expected.trim() || !(instructions.trim() || model || skill)) {
      setError("Enter an evaluation task, expected phrase, and a proposed instruction, skill or model change.");
      return;
    }
    setError("");
    confirm({ action: { type: "train", agentId, task: task.trim(), expected: expected.trim(), instructions: instructions.trim(), skill, model },
      title: "Run coaching evaluation", detail: `Run two isolated model calls to compare the current and proposed configuration for ${hrName(employee)}. ${snapshot.policy.autoCoach
        ? "HR may apply the candidate automatically if it passes the evaluation."
        : "You can review the result before applying the candidate."}`, label: "Confirm evaluation" });
  }

  return <HrSection title="Coaching and skills" actions={<FlaskConical size={15} className="text-slate-300" aria-hidden="true" />}>
    {training && <div className="grid gap-2.5 rounded-lg border border-white/10 bg-black/10 p-2.5" data-testid="hr-coaching-result">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-slate-100">Latest A/B evaluation</h4>
        <HrBadge tone={training.passed ? "good" : "waiting"}>{training.applied ? "Applied" : training.passed ? "Passed" : "No measured improvement"}</HrBadge>
      </div>
      <HrFacts items={[
        ...(training.skill ? [{ label: "Skill", value: training.skill }] : []),
        ...(training.model ? [{ label: "Candidate model", value: training.model }] : []),
      ]} />
      {training.instructions && <details className="text-xs text-slate-300">
        <summary className="cursor-pointer text-slate-200">Proposed instructions</summary>
        <p className="mt-1 whitespace-pre-wrap break-words">{training.instructions}</p>
      </details>}
      <div className={hrGrid}>
        {[{ label: "Baseline", response: training.before }, { label: "Candidate", response: training.after }].map(({ label, response }) => (
          <div className="min-w-0 rounded-lg bg-black/20 p-2" key={label}>
            <h4 className="text-xs font-semibold">{label}</h4>
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs text-slate-200">{response || "No response"}</pre>
          </div>
        ))}
      </div>
      {editable && <div className="flex flex-wrap gap-2">
        {training.passed && !training.applied && <button className={hrPrimary} type="button" disabled={busy}
          onClick={() => confirm({ action: { type: "apply", agentId }, title: "Apply tested changes", detail: `Install the passing configuration for ${hrName(employee)}. Future tasks will use the updated profile.`, label: "Apply changes" })}>Apply tested changes</button>}
        {employee.canRollback && <button className={hrButton} type="button" disabled={busy}
          onClick={() => confirm({ action: { type: "rollback", agentId }, title: "Roll back coaching", detail: `Restore the configuration saved before the last coaching update for ${hrName(employee)}.`, label: "Roll back changes" })}>Roll back</button>}
      </div>}
    </div>}
    {!editable ? <p className={hrMuted}>{protectedAgent ? "This profile is protected from coaching changes." : "Coaching requires an active, available employee."}</p> :
      <form data-testid="hr-coaching-form" onSubmit={submit}>
        <fieldset disabled={busy} className="grid min-w-0 gap-3">
          <p className={hrMuted}>Use the same task to test the current and proposed profile. The candidate must meet the expected phrase check where the baseline missed it.</p>
          <div className={hrGrid}>
            <HrField label="Trusted skill"><select className={hrInput} value={skill} onChange={(event) => setSkill(event.target.value)}>
              <option value="">Keep current skills</option>
              {snapshot.skills.filter((entry) => !employee.skills.includes(entry)).map((entry) => <option key={entry}>{entry}</option>)}
            </select></HrField>
            <HrField label="Candidate model"><select className={hrInput} value={model} onChange={(event) => setModel(event.target.value)}>
              <option value="">Keep current model</option>
              {snapshot.models.filter((entry) => entry !== employee.model).map((entry) => <option key={entry}>{entry}</option>)}
            </select></HrField>
          </div>
          <HrField label="Coaching instructions"><textarea className={hrInput} rows={2} maxLength={4000} value={instructions}
            onChange={(event) => setInstructions(event.target.value)} /></HrField>
          <HrField label="Evaluation task"><textarea className={hrInput} rows={2} required maxLength={4000} value={task}
            onChange={(event) => setTask(event.target.value)} /></HrField>
          <HrField label="Expected phrase"><input className={hrInput} required maxLength={300} value={expected}
            onChange={(event) => setExpected(event.target.value)} /></HrField>
          {error && <p role="alert" className="text-xs text-rose-100">{error}</p>}
          <button type="submit" className={`${hrPrimary} justify-self-start`}>Review A/B test</button>
        </fieldset>
      </form>}
  </HrSection>;
}

function Assignment({ snapshot, organization, employee, busy, confirm }: {
  snapshot: HrSnapshot; organization?: OfficeOrganization; employee: HrEmployee; busy: boolean; confirm: HrConfirm;
}) {
  const [department, setDepartment] = useState(employee.department);
  const [role, setRole] = useState(employee.role);
  const departmentId = useId();
  const departments = uniqueNames([
    ...snapshot.policy.departments.map((entry) => entry.department), ...snapshot.employees.map((entry) => entry.department),
    ...(organization?.departments.map(({ name }) => name) ?? []),
  ]);
  const studio = organization ? getOrganizationMember(organization, employee.agentId) : null;
  const studioDepartment = organization?.departments.find(({ id }) => id === studio?.departmentId)?.name;
  const proposedStudioDepartment = studioDepartment || employee.department;
  const proposedStudioRole = studio?.role || employee.role;
  const canImport = proposedStudioDepartment && proposedStudioRole && (proposedStudioDepartment !== employee.department || proposedStudioRole !== employee.role);

  function reassign(department: string, role: string) {
    if (!department.trim() || !role.trim() || busy) return;
    confirm({ action: { type: "reassign", agentId: employee.agentId, department: department.trim(), role: role.trim() },
      title: "Confirm assignment", detail: `Assign ${hrName(employee)} as ${role.trim()} in ${department.trim()}.`, label: "Save assignment" });
  }
  return <details className="rounded-lg border border-white/10 p-2.5">
    <summary className="cursor-pointer text-xs font-semibold text-slate-100">Department and role</summary>
    <form className="mt-3" onSubmit={(event) => { event.preventDefault(); reassign(department, role); }}>
      <fieldset disabled={busy} className="grid min-w-0 gap-2.5">
        <div className={hrGrid}>
          <HrField label="Employee department"><input className={hrInput} required maxLength={MAX_ORGANIZATION_LABEL} list={departmentId}
            value={department} onChange={(event) => setDepartment(event.target.value)} /></HrField>
          <datalist id={departmentId}>{departments.map((name) => <option key={name} value={name} />)}</datalist>
          <HrField label="Employee role"><input className={hrInput} required maxLength={MAX_ORGANIZATION_LABEL} value={role}
            onChange={(event) => setRole(event.target.value)} /></HrField>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={hrButton} disabled={!department.trim() || !role.trim() || (department === employee.department && role === employee.role)}>Review assignment</button>
          {canImport && <button type="button" className={hrButton} onClick={() => reassign(proposedStudioDepartment, proposedStudioRole)}>Import Studio assignment</button>}
        </div>
      </fieldset>
    </form>
  </details>;
}

function Handover({ employees, employee, busy, confirm }: {
  employees: HrEmployee[]; employee: HrEmployee; busy: boolean; confirm: HrConfirm;
}) {
  const [targetId, setTargetId] = useState("");
  const [notes, setNotes] = useState("");
  const targets = employees.filter((target) => target.agentId !== employee.agentId && target.status === "active"
    && !target.busy && !isProtectedEmployee(target));
  const target = targets.find((entry) => entry.agentId === targetId);
  return <details className="rounded-lg border border-white/10 p-2.5">
    <summary className="cursor-pointer text-xs font-semibold text-slate-100">Hand over knowledge and work</summary>
    <p className="mt-2 text-xs text-slate-400">The recipient gets saved role memory and outstanding HR assignments. Use notes to summarize knowledge from prior chats.</p>
    <form className="mt-3" onSubmit={(event) => {
      event.preventDefault();
      if (!target || busy) return;
      confirm({ action: { type: "transfer", agentId: employee.agentId, targetId, notes: notes.trim() }, title: "Confirm handover",
        detail: `Transfer knowledge and eligible outstanding work from ${hrName(employee)} to ${hrName(target)}.${employee.status === "archived" ? "" : " Move the original profile to standby or archive it after reviewing the handover."}`,
        label: "Confirm handover" });
    }}>
      <fieldset disabled={busy || !targets.length} className="grid min-w-0 gap-2.5">
        <HrField label="Receiving employee"><select className={hrInput} required value={target?.agentId ?? ""}
          onChange={(event) => setTargetId(event.target.value)}>
          <option value="">{targets.length ? "Select an active employee" : "No active employee available"}</option>
          {targets.map((entry) => <option key={entry.agentId} value={entry.agentId}>{hrName(entry)}</option>)}
        </select></HrField>
        <HrField label="Handover notes"><textarea className={hrInput} rows={2} maxLength={4000} value={notes}
          onChange={(event) => setNotes(event.target.value)} /></HrField>
        <button type="submit" className={`${hrButton} justify-self-start`} disabled={!target}>Review handover</button>
      </fieldset>
    </form>
  </details>;
}

function restoreDetail(employee: HrEmployee) {
  const renewal = employee.temporary && employee.expiresAt !== null && employee.expiresAt <= Date.now();
  return `Return ${hrName(employee)} to the active roster subject to staffing limits.${renewal ? " Restore also renews the expired temporary appointment for 30 days." : ""}`;
}

function Lifecycle({ snapshot, organization, employee, confirm, busy }: {
  snapshot: HrSnapshot; organization?: OfficeOrganization; employee: HrEmployee; confirm: HrConfirm; busy: boolean;
}) {
  const { status, agentId } = employee;
  const protectedAgent = isProtectedEmployee(employee);
  const name = hrName(employee);
  function change(type: "standby" | "archive" | "restore", title: string, detail: string) {
    confirm({ action: { type, agentId }, title, detail, label: title });
  }
  return <HrSection title="Profile lifecycle" actions={<Archive size={15} className="text-slate-300" aria-hidden="true" />}>
    {protectedAgent ? <p className={hrMuted}>Protected employees stay active. Their staffing assignments and lifecycle are locked.</p> : <>
      {employee.busy && <p className={hrMuted}>Wait for the current task to finish before changing this profile.</p>}
      {status !== "archived" && <>
        <Assignment key={`${employee.department}:${employee.role}`} snapshot={snapshot} organization={organization}
          employee={employee} confirm={confirm} busy={busy || employee.busy} />
      </>}
      <Handover employees={snapshot.employees} employee={employee} confirm={confirm} busy={busy || employee.busy} />
      <div className="flex flex-wrap gap-2">
        {status === "active" && <button type="button" className={hrButton} disabled={busy || employee.busy} onClick={() =>
          change("standby", "Move to standby", `${name} will leave the active roster until restored.`)}>Move to standby</button>}
        {status !== "archived" && <button type="button" className={hrButton} disabled={busy || employee.busy} onClick={() =>
          change("archive", "Archive profile", `Archive ${name} to remove the profile from staffing. You can restore it later.`)}>Archive profile</button>}
        {status !== "active" && <button type="button" className={hrPrimary} disabled={busy || employee.busy} onClick={() =>
          change("restore", "Restore profile", restoreDetail(employee))}>Restore profile</button>}
        {status === "archived" && <button type="button" className={hrDanger} disabled={busy || employee.busy} onClick={() => {
          const action: HrAction = { type: "delete", agentId, confirm: agentId };
          confirm({ action, title: "Permanently dismiss profile", detail: `Permanently remove ${name} and the profile files and sessions held by this adapter. This action is irreversible.`,
            label: "Dismiss permanently", destructive: true });
        }}>Dismiss permanently</button>}
      </div>
    </>}
  </HrSection>;
}

export function HrEmployees({ snapshot, organization, confirm, busy }: {
  snapshot: HrSnapshot; organization?: OfficeOrganization; confirm: HrConfirm; busy: boolean;
}) {
  const [selectedId, setSelectedId] = useState("");
  const employees = [...snapshot.employees].sort((a, b) => hrName(a).localeCompare(hrName(b)) || a.agentId.localeCompare(b.agentId));
  const employee = employees.find((entry) => entry.agentId === selectedId) ?? employees[0];
  if (!employee) return <HrSection title="Employees"><p className={hrMuted}>No employee records.</p></HrSection>;
  return <div className="grid gap-3">
    <HrField label="Employee"><select data-testid="hr-employee-select" className={hrInput} value={employee.agentId} onChange={(event) => setSelectedId(event.target.value)}>
      {employees.map((entry) => <option key={entry.agentId} value={entry.agentId}>{hrName(entry)}{entry.status !== "active" ? ` · ${entry.status}` : ""}</option>)}
    </select></HrField>
    <Dossier employee={employee} />
    <Coaching key={`coaching:${employee.agentId}`} snapshot={snapshot} employee={employee} confirm={confirm} busy={busy} />
    <Lifecycle key={`lifecycle:${employee.agentId}`} snapshot={snapshot} organization={organization} employee={employee} confirm={confirm} busy={busy} />
  </div>;
}
