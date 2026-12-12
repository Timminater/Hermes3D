"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { BriefcaseBusiness, ClipboardList, LayoutDashboard, Settings2, Users } from "lucide-react";
import type { OfficeOrganization } from "@/features/office/organization/organizationState";
import { HrEmployees } from "./HrEmployees";
import { HrPolicyPanel } from "./HrPolicyPanel";
import { HrStaffing, REQUEST_STATUS, type HrConfirmation, type HrConfirm } from "./HrStaffing";
import type { HrAction, HrSnapshot } from "./hrTypes";
import { HrBadge, HrSection, hrButton, hrDanger, hrDateTime, hrInput, hrMatch, hrMuted, hrPrimary,
  hrSurface, isProtectedEmployee, staffingUsage, uniqueNames } from "./hrUi";
import type { HrController } from "./useHr";

const views = [
  { id: "overview", label: "Overview", Icon: LayoutDashboard },
  { id: "staffing", label: "Staffing", Icon: BriefcaseBusiness },
  { id: "employees", label: "Employees", Icon: Users },
  { id: "policy", label: "Policy", Icon: Settings2 },
  { id: "activity", label: "Activity", Icon: ClipboardList },
] as const;
type View = typeof views[number]["id"];
type Confirmation = HrConfirmation & { revision: number };

type Props = { hr: HrController; organization?: OfficeOrganization };

function Overview({ snapshot, organization, changeView }: {
  snapshot: HrSnapshot; organization?: OfficeOrganization; changeView: (view: View) => void;
}) {
  const active = snapshot.employees.filter((employee) => employee.status === "active");
  const available = active.filter((employee) => !employee.busy && !isProtectedEmployee(employee)).length;
  const awaiting = snapshot.requests.filter((entry) => entry.status === "pending").length;
  const departments = uniqueNames([
    ...(organization?.departments.map(({ name }) => name) ?? []), ...snapshot.policy.departments.map((entry) => entry.department),
    ...snapshot.employees.map((employee) => employee.department),
  ]);
  const unassigned = snapshot.employees.some((employee) => !employee.department && employee.status !== "archived");
  const stats = [{ label: "Active profiles", count: active.length }, { label: "Available staff", count: available }, { label: "Awaiting approval", count: awaiting }];
  return <div className="grid gap-3">
    <dl className="grid grid-cols-3 gap-1.5 sm:gap-2.5">
      {stats.map(({ label, count }) => <div key={label} className={`${hrSurface} p-2.5`}>
        <dt className="text-[11px] leading-snug text-slate-300">{label}</dt>
        <dd className="font-mono text-2xl font-semibold tabular-nums text-emerald-100">{count}</dd>
      </div>)}
    </dl>
    <HrSection title="Department workload" actions={<button type="button" className={hrPrimary} onClick={() => changeView("staffing")}>Request staff</button>}>
      {departments.length === 0 && !unassigned && <p className={hrMuted}>No departments with staffing activity.</p>}
      {[...departments, ...(unassigned ? [""] : [])].map((department) => {
        const { limits, departmentStaff, departmentCredits } = staffingUsage(snapshot, department, "");
        const busy = departmentStaff.filter((employee) => employee.status === "active" && employee.busy).length;
        const available = departmentStaff.filter((employee) => employee.status === "active" && !employee.busy && !isProtectedEmployee(employee)).length;
        const standby = departmentStaff.filter((employee) => employee.status === "standby").length;
        const total = departmentStaff.length;
        const seats = limits && limits.maxStaff > 0 ? Math.min(100, Math.round(total / limits.maxStaff * 100)) : 0;
        return <div className="grid gap-1.5 rounded-lg border border-white/10 bg-black/10 p-2.5" key={hrMatch(department)}>
          <div className="flex flex-wrap items-baseline justify-between gap-1.5 text-xs">
            <h4 className="min-w-0 break-words font-semibold text-slate-100">{department || "Unassigned"}</h4>
            <span className="font-mono tabular-nums text-emerald-100">{total}{limits ? ` / ${limits.maxStaff}` : ""} staff</span>
          </div>
          {limits && limits.maxStaff > 0 && <div className="h-1 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
            <div className="h-full rounded-full bg-emerald-300/70" style={{ width: `${seats}%` }} />
          </div>}
          <p className="flex flex-wrap justify-between gap-1.5 text-[11px] text-slate-300">
            <span>{busy} busy · {available} available{standby > 0 ? ` · ${standby} standby` : ""}</span>
            <span>{departmentCredits}{limits ? ` / ${limits.budget}` : ""} credits</span>
          </p>
        </div>;
      })}
    </HrSection>
    <HrSection title="Staffing policy" actions={<button type="button" className={hrButton} onClick={() => changeView("policy")}>Edit policy</button>}>
      <div className="flex flex-wrap gap-2">
        <HrBadge tone={snapshot.policy.autoHire ? "good" : "neutral"}>{snapshot.policy.autoHire ? "Automatic temporary hiring" : "Hiring by approval"}</HrBadge>
        <HrBadge tone={snapshot.policy.autoCoach ? "good" : "neutral"}>{snapshot.policy.autoCoach ? "Automatic coaching approval" : "Coaching by approval"}</HrBadge>
      </div>
    </HrSection>
  </div>;
}

function Activity({ snapshot, confirm, busy }: { snapshot: HrSnapshot; confirm: HrConfirm; busy: boolean }) {
  const reports = [...snapshot.reports].sort((a, b) => b.at - a.at);
  const audit = [...snapshot.audit].sort((a, b) => b.at - a.at);
  return <div className="grid gap-3">
    <HrSection title="Weekly reports" actions={<button type="button" className={hrPrimary} disabled={busy}
      onClick={() => confirm({ action: { type: "review" }, title: "Run HR review", detail: "Generate a staffing and performance report for this office using recorded activity.",
        label: "Generate report" })}>Run review</button>}>
      {reports.length ? reports.map(({ at, text }, index) => <details key={`${at}:${index}`} open={index === 0 || undefined}
        className="rounded-lg border border-white/10 bg-black/10 p-2.5">
        <summary className="cursor-pointer text-xs font-medium text-slate-100">{hrDateTime(at)}</summary>
        <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-200">{text}</p>
      </details>) : <p className={hrMuted}>No weekly reports yet.</p>}
    </HrSection>
    <HrSection title="Audit log">
      {audit.length ? <ol className="divide-y divide-white/10">
        {audit.map(({ at, action, detail }, index) => <li className="py-2 first:pt-0 last:pb-0" key={`${at}:${index}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-1 text-xs">
            <span className="break-words font-semibold capitalize text-slate-100">{action.replace(/[_-]/g, " ")}</span>
            <time className="text-slate-400" dateTime={new Date(at).toISOString()}>{hrDateTime(at)}</time>
          </div>
          <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-slate-300">{detail}</p>
        </li>)}
      </ol> : <p className={hrMuted}>No HR actions recorded yet.</p>}
    </HrSection>
  </div>;
}

function ConfirmDialog({ confirmation, revision, uncertain, busy, error, close, submit }: {
  confirmation: Confirmation; revision: number; uncertain: boolean; busy: boolean; error: string | null;
  close: () => void; submit: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const detailId = useId();
  const [challenge, setChallenge] = useState("");
  const check = confirmation.action.type === "delete" ? confirmation.action.agentId : null;
  const stale = !uncertain && revision !== confirmation.revision;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    return () => { if (typeof dialog.close === "function") dialog.close(); };
  }, []);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || stale || (check && challenge !== check)) return;
    submit();
  }
  return <dialog ref={ref} data-testid="hr-action-confirmation" aria-labelledby={titleId} aria-describedby={detailId}
    className="fixed inset-0 m-auto w-[min(calc(100vw-2rem),28rem)] overflow-auto rounded-xl border border-emerald-300/30 bg-[#101b20] p-4 text-slate-50 shadow-2xl backdrop:bg-black/70 sm:p-5"
    onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
    <form className="grid gap-3" onSubmit={onSubmit}>
      <h3 id={titleId} className="text-base font-semibold">{confirmation.title}</h3>
      <p id={detailId} className="break-words text-sm leading-relaxed text-slate-300">{confirmation.detail}</p>
      {check && <label className="grid gap-2 text-xs text-slate-200">Type the profile ID <code className="break-all font-medium text-slate-50">{check}</code>
        <input aria-label="Profile ID confirmation" autoComplete="off" required className={hrInput} value={challenge} onChange={(event) => setChallenge(event.target.value)} />
      </label>}
      {stale && !busy && <p role="alert" className="text-xs text-amber-100">HR records changed. Close this dialog and review the current action.</p>}
      {error && <p role="alert" className="break-words text-sm text-rose-100">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={hrButton} onClick={close} disabled={busy}>{uncertain ? "Close" : "Cancel"}</button>
        <button type="submit" className={confirmation.destructive ? hrDanger : hrPrimary}
          disabled={busy || stale || Boolean(check && challenge !== check)}>
          {busy ? "Working…" : uncertain ? "Retry same action" : confirmation.label}
        </button>
      </div>
    </form>
  </dialog>;
}

function resultFeedback(action: HrAction, previous: HrSnapshot, next: HrSnapshot) {
  if (action.type === "request" || action.type === "approve" || action.type === "reject") {
    const known = new Set(previous.requests.map((request) => request.id));
    const request = action.type === "request" ? next.requests.find((entry) => !known.has(entry.id) && entry.role === action.role
      && entry.department === action.department && entry.project === action.project && entry.task === action.task)
      : next.requests.find((entry) => entry.id === action.requestId);
    if (request) return `${REQUEST_STATUS[request.status].label}${request.reason ? ` · ${request.reason}` : ""}`;
    return "Staffing records updated.";
  }
  if (action.type === "train") return "A/B evaluation completed. Review the comparison in the employee dossier.";
  if (action.type === "policy") return "HR policy saved.";
  if (action.type === "review") return "HR report generated.";
  return "Employee dossier updated.";
}

const actionLabels: Record<HrAction["type"], string> = {
  request: "staffing request", approve: "staffing approval", reject: "vacancy rejection", policy: "policy update",
  review: "report generation", standby: "move to standby", archive: "profile archive", restore: "profile restoration",
  rollback: "coaching rollback", apply: "coaching update", delete: "permanent dismissal", transfer: "employee handover",
  reassign: "employee reassignment", train: "coaching evaluation",
};

function submissionLabel(action: HrAction) {
  const label = actionLabels[action.type];
  if (action.type === "request") return `${label} for ${action.role} in ${action.department}`;
  if ("agentId" in action) return `${label} for ${action.agentId}`;
  if ("requestId" in action) return `${label} for request ${action.requestId}`;
  return label;
}

function HrPanelContent({ hr, organization, snapshot }: Props & { snapshot: HrSnapshot }) {
  const [view, setView] = useState<View>("overview");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [requestVersion, setRequestVersion] = useState(0);
  const [policyVersion, setPolicyVersion] = useState(0);
  const unconfirmed = hr.unconfirmedAction !== null;
  const busy = hr.busy || unconfirmed;
  const confirm: HrConfirm = (entry) => {
    if (busy) return;
    setError(null);
    setFeedback("");
    setConfirmation({ ...entry, revision: snapshot.revision });
  };
  function finish(action: HrAction, next: HrSnapshot) {
    setFeedback(resultFeedback(action, snapshot, next));
    if (action.type === "request") setRequestVersion((value) => value + 1);
    if (action.type === "policy") setPolicyVersion((value) => value + 1);
    setConfirmation(null);
  }
  async function submit(action: HrAction, revision?: number) {
    setError(null);
    try {
      finish(action, await hr.act(action, revision));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Studio could not perform the HR action.");
    }
  }
  const queued = snapshot.requests.filter((request) => request.status === "pending").length;
  return <div data-testid="hr-panel" className="@container grid min-w-0 gap-3 p-3 pt-0 text-slate-100">
    <nav aria-label="HR sections" className="flex flex-wrap gap-1.5 rounded-xl border border-white/10 bg-black/20 p-1.5">
      {views.map(({ id, label, Icon }) => <button key={id} type="button" className={`${hrButton} flex-1 border-transparent px-2 ${view === id ? "border-emerald-300/25 bg-emerald-300/15 text-emerald-100" : ""}`}
        aria-label={label} aria-current={view === id ? "page" : undefined} aria-description={id === "staffing" && queued > 0 ? `${queued} awaiting approval` : undefined}
        onClick={() => { setView(id); setFeedback(""); }}>
        <Icon size={14} className="shrink-0" aria-hidden="true" />{label}
        {id === "staffing" && queued > 0 && <span aria-hidden="true" className="rounded-full bg-amber-200/20 px-1.5 tabular-nums text-amber-100">{queued}</span>}
      </button>)}
    </nav>
    {hr.error && <div className="grid justify-items-start gap-2 rounded-lg border border-rose-300/25 p-2.5">
      <p role="alert" className="break-words text-xs text-rose-100">{hr.error}</p>
      <button type="button" className={hrButton} onClick={() => { void hr.refresh(); }}>Refresh HR</button>
    </div>}
    {feedback && <p role="status" className="break-words rounded-lg border border-emerald-300/25 bg-emerald-300/5 p-2.5 text-xs text-emerald-100">{feedback}</p>}
    {!confirmation && error && <p role="alert" className="break-words text-xs text-rose-100">{error}</p>}
    {!confirmation && hr.unconfirmedAction && <div className="grid justify-items-start gap-2 rounded-lg border border-amber-300/25 p-2.5">
      <p role="status" className="break-words text-xs text-amber-100">The gateway has yet to confirm the {submissionLabel(hr.unconfirmedAction)}.</p>
      <button type="button" className={hrButton} disabled={hr.busy} onClick={() => {
        if (hr.unconfirmedAction) void submit(hr.unconfirmedAction);
      }}>Retry same action</button>
    </div>}
    {view === "overview" && <Overview snapshot={snapshot} organization={organization} changeView={setView} />}
    {view === "staffing" && <HrStaffing snapshot={snapshot} organization={organization} confirm={confirm} busy={busy} requestVersion={requestVersion} />}
    {view === "employees" && <HrEmployees snapshot={snapshot} organization={organization} confirm={confirm} busy={busy} />}
    {view === "policy" && <HrPolicyPanel key={policyVersion} snapshot={snapshot} organization={organization} confirm={confirm} busy={busy} />}
    {view === "activity" && <Activity snapshot={snapshot} confirm={confirm} busy={busy} />}
    {confirmation && <ConfirmDialog confirmation={confirmation} revision={snapshot.revision} uncertain={unconfirmed} busy={hr.busy} error={error}
      close={() => { setConfirmation(null); setError(null); }} submit={() => { void submit(confirmation.action, confirmation.revision); }} />}
  </div>;
}

export function HrPanel({ hr, organization }: Props) {
  if (!hr.enabled) return <p className={`p-3 ${hrMuted}`}>Connect to an authenticated standalone adapter with HR enabled.</p>;
  if (!hr.snapshot) return <div className="grid justify-items-start gap-2 p-3">
    {hr.error ? <>
      <p role="alert" className="break-words text-xs text-rose-100">{hr.error}</p>
      <button type="button" className={hrButton} onClick={() => { void hr.refresh(); }}>Retry HR</button>
    </> : <p role="status" className={hrMuted}>Loading HR records…</p>}
  </div>;
  return <HrPanelContent key={hr.scopeKey} hr={hr} organization={organization} snapshot={hr.snapshot} />;
}
