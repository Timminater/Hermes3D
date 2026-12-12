import { useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
import { MAX_ORGANIZATION_LABEL, type OfficeOrganization } from "@/features/office/organization/organizationState";
import type { HrConfirm } from "./HrStaffing";
import type { HrDepartment, HrPolicy, HrProject, HrSnapshot } from "./hrTypes";
import { HrField, HrSection, hrButton, hrGrid, hrInput, hrMatch, hrMuted, hrName, hrPrimary } from "./hrUi";

const IDLE_LABELS = ["Review work", "Evaluate transfer", "Consider standby", "Consider archive", "Consider dismissal"];
const PERMANENTLY_PROTECTED = new Set(["hermes", "hr-manager"]);
const FLAG_STYLE = "flex items-start gap-2 rounded-lg border border-white/10 p-2.5 text-xs leading-relaxed text-slate-200";

function BudgetEditor({ draft, setDraft, organization }: {
  draft: HrPolicy; setDraft: (draft: HrPolicy) => void; organization?: OfficeOrganization;
}) {
  const departments = draft.departments;
  const projects = draft.projects;
  function updateDepartment(index: number, patch: Partial<HrDepartment>) {
    setDraft({ ...draft, departments: departments.map((entry, position) => position === index ? { ...entry, ...patch } : entry) });
  }
  function updateProject(index: number, patch: Partial<HrProject>) {
    setDraft({ ...draft, projects: projects.map((entry, position) => position === index ? { ...entry, ...patch } : entry) });
  }
  return <>
    <HrSection title="Department limits">
      <p className={hrMuted}>Set the staff cap and staffing credits available in each department.</p>
      {departments.map(({ department, maxStaff, budget }, index) => <div key={index} className="min-w-0 space-y-2 rounded-lg border border-white/10 p-2.5">
        <HrField label="Department name"><input className={hrInput} required maxLength={MAX_ORGANIZATION_LABEL} list="hr-policy-departments"
          value={department} onChange={(event) => updateDepartment(index, { department: event.target.value })} /></HrField>
        <div className={hrGrid}>
          <HrField label="Maximum staff"><input className={hrInput} type="number" min="0" step="1" required
            value={Number.isNaN(maxStaff) ? "" : maxStaff} onChange={(event) => updateDepartment(index, { maxStaff: event.target.valueAsNumber })} /></HrField>
          <HrField label="Department credits"><input className={hrInput} type="number" min="0" step="1" required
            value={Number.isNaN(budget) ? "" : budget} onChange={(event) => updateDepartment(index, { budget: event.target.valueAsNumber })} /></HrField>
        </div>
        <button type="button" className={hrButton} onClick={() => setDraft({ ...draft, departments: departments.filter((_, position) => position !== index) })}>Remove department limit</button>
      </div>)}
      <datalist id="hr-policy-departments">{organization?.departments.map(({ id, name }) => <option key={id} value={name} />)}</datalist>
      <button type="button" className={`${hrButton} justify-self-start`} onClick={() => setDraft({ ...draft,
        departments: [...departments, { department: "", maxStaff: 0, budget: 0 }] })}>Add department limit</button>
    </HrSection>
    <HrSection title="Project budgets">
      <p className={hrMuted}>A new hire also needs credits in its project. Staffing credits track headcount commitments.</p>
      {projects.map(({ project, budget }, index) => <div key={index} className="min-w-0 space-y-2 rounded-lg border border-white/10 p-2.5">
        <div className={hrGrid}>
          <HrField label="Project name"><input className={hrInput} required maxLength={MAX_ORGANIZATION_LABEL}
            value={project} onChange={(event) => updateProject(index, { project: event.target.value })} /></HrField>
          <HrField label="Project credits"><input className={hrInput} type="number" min="0" step="1" required
            value={Number.isNaN(budget) ? "" : budget} onChange={(event) => updateProject(index, { budget: event.target.valueAsNumber })} /></HrField>
        </div>
        <button type="button" className={hrButton} onClick={() => setDraft({ ...draft, projects: projects.filter((_, position) => position !== index) })}>Remove project budget</button>
      </div>)}
      <button type="button" className={`${hrButton} justify-self-start`} onClick={() => setDraft({ ...draft,
        projects: [...projects, { project: "", budget: 0 }] })}>Add project budget</button>
    </HrSection>
  </>;
}

function validBudgets(draft: HrPolicy) {
  const whole = (value: number) => Number.isSafeInteger(value) && value >= 0;
  const unique = (names: string[]) => names.every((name) => hrMatch(name)) && new Set(names.map(hrMatch)).size === names.length;
  return unique(draft.departments.map(({ department }) => department)) && unique(draft.projects.map(({ project }) => project))
    && draft.departments.every(({ budget, maxStaff }) => whole(budget) && whole(maxStaff)) && draft.projects.every(({ budget }) => whole(budget));
}

function policyKey(policy: HrPolicy) {
  return JSON.stringify(policy);
}

export function HrPolicyPanel({ snapshot, organization, confirm, busy }: {
  snapshot: HrSnapshot; organization?: OfficeOrganization; confirm: HrConfirm; busy: boolean;
}) {
  const [edit, setEdit] = useState<{ baseline: string; draft: HrPolicy }>();
  const [error, setError] = useState("");
  const current = policyKey(snapshot.policy);
  const draft = edit?.draft ?? snapshot.policy;
  const stale = edit && edit.baseline !== current && policyKey(edit.draft) !== current;
  const changed = policyKey(draft) !== current;
  const protectedIds = new Set(draft.protectedIds);
  const candidates = snapshot.employees.filter((employee) => employee.status === "active" && !PERMANENTLY_PROTECTED.has(employee.agentId));
  const setDraft = (patch: HrPolicy) => setEdit({ baseline: edit?.baseline ?? current, draft: patch });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || stale || !changed) return;
    if (!validBudgets(draft)) {
      setError("Use unique names and whole nonnegative limits in the department and project budgets.");
      return;
    }
    if (draft.idleDays.some((value, index) => !Number.isSafeInteger(value) || value <= 0 || (index > 0 && value <= draft.idleDays[index - 1]))) {
      setError("Enter five positive inactivity thresholds in ascending order.");
      return;
    }
    const policy = { ...draft, departments: draft.departments.map((entry) => ({ ...entry, department: entry.department.trim() })),
      projects: draft.projects.map((entry) => ({ ...entry, project: entry.project.trim() })) };
    setError("");
    const detail = policy.autoHire
      ? "Save these budgets and allow HR to automatically fill temporary vacancies and run the assigned tasks when both budgets permit. Permanent hires require approval."
      : "Save these budgets and require approval for new hires.";
    confirm({ action: { type: "policy", policy }, title: "Confirm HR policy", label: "Save HR policy",
      detail: `${detail}${policy.autoCoach ? " Passing coaching evaluations may be applied automatically." : " Coaching changes require manual approval."}` });
  }

  return <form data-testid="hr-policy-form" onSubmit={submit}>
    <fieldset disabled={busy} className="grid min-w-0 gap-3">
      <HrSection title="Automation">
        <label className={FLAG_STYLE}><input type="checkbox" className="mt-0.5 accent-emerald-500" checked={draft.autoHire}
          onChange={(event) => setDraft({ ...draft, autoHire: event.target.checked })} /><span><b>Automatic temporary hiring</b><br />Fill temporary vacancies within both budgets when no eligible employee is available. Permanent hires require approval.</span></label>
        <label className={FLAG_STYLE}><input type="checkbox" className="mt-0.5 accent-emerald-500" checked={draft.autoCoach}
          onChange={(event) => setDraft({ ...draft, autoCoach: event.target.checked })} /><span><b>Automatic coaching approval</b><br />Apply candidate changes after a passing A/B test.</span></label>
      </HrSection>
      <BudgetEditor draft={draft} setDraft={setDraft} organization={organization} />
      <HrSection title="Protected employees" actions={<ShieldCheck size={15} className="text-emerald-200" aria-hidden="true" />}>
        <p className={hrMuted}>The primary agent and HR Manager are always protected. Add protection for other critical active employees.</p>
        {candidates.map((employee) => <label key={employee.agentId} className="flex min-w-0 items-center gap-2 text-sm text-slate-200">
          <input type="checkbox" className="accent-emerald-500" checked={protectedIds.has(employee.agentId)} onChange={(event) => {
            setDraft({ ...draft, protectedIds: event.target.checked ? [...draft.protectedIds, employee.agentId] : draft.protectedIds.filter((id) => id !== employee.agentId) });
          }} /><span className="min-w-0 break-words">{hrName(employee)}</span>
        </label>)}
      </HrSection>
      <HrSection title="Inactivity review">
        <p className={hrMuted}>Days without a recorded run before each recommendation. An operator decides whether to act on a recommendation. Review moves expired temporary appointments to standby when staff are idle.</p>
        <div className={hrGrid}>
          {draft.idleDays.map((days, index) => <HrField key={index} label={IDLE_LABELS[index] ?? "Review threshold"}>
            <input className={hrInput} type="number" min="1" step="1" required value={Number.isNaN(days) ? "" : days}
              onChange={(event) => setDraft({ ...draft, idleDays: draft.idleDays.map((value, position) => position === index ? event.target.valueAsNumber : value) })} />
          </HrField>)}
        </div>
      </HrSection>
      {error && <p role="alert" className="text-xs text-rose-100">{error}</p>}
      {stale && <p role="alert" className="text-xs text-amber-100">Another operator updated HR policy. Reload the current policy to edit it.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={hrPrimary} disabled={!changed || Boolean(stale)}>Review policy changes</button>
        {changed && <button type="button" className={hrButton} onClick={() => { setEdit(undefined); setError(""); }}>Reload current policy</button>}
      </div>
    </fieldset>
  </form>;
}
