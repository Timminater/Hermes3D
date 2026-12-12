"use client";

import { useMemo, useRef, useState } from "react";
import { t, tError } from "@/i18n";
import { randomUUID } from "@/lib/uuid";
import { planDeskAllocation, type DeskAllocationAgent, type DeskPlacement, type OfficeDesk } from "./deskAllocation";
import {
  getOrganizationMember, MAX_DEPARTMENTS, MAX_ORGANIZATION_LABEL, parseOfficeOrganization,
  removeOrganizationDepartment, updateOrganizationMember, wouldCreateReportingCycle,
  type OfficeOrganization,
} from "./organizationState";

const input = "min-w-0 w-full rounded-md border border-white/15 bg-[#0b1119] px-2 py-1.5 text-sm text-slate-100";
const button = "rounded-md border border-cyan-400/30 bg-cyan-400/10 px-2.5 py-1.5 text-sm text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-40";
const field = "grid gap-1 text-xs text-slate-300";

type Props = {
  organization: OfficeOrganization;
  agents: readonly DeskAllocationAgent[];
  deskAgentIds: ReadonlySet<string>;
  desks: readonly OfficeDesk[] | null;
  deskAssignments: Readonly<Record<string, string>>;
  onSaveOrganization: (draft: OfficeOrganization) => Promise<void>;
  onSaveDeskAssignments: (placements: DeskPlacement[], organizationRevision: number) => Promise<void>;
};

function ReportingChart({ agents, organization }: Pick<Props, "agents" | "organization">) {
  const knownIds = new Set(agents.map((agent) => agent.agentId));
  const children = new Map<string | null, DeskAllocationAgent[]>();
  const departments = new Map(organization.departments.map((department) => [department.id, department]));
  const members = new Map(organization.members.map((member) => [member.agentId, member]));
  for (const agent of agents) {
    const managerId = members.get(agent.agentId)?.managerId;
    const parent = managerId && knownIds.has(managerId) ? managerId : null;
    const reports = children.get(parent) ?? [];
    reports.push(agent);
    children.set(parent, reports);
  }
  const renderReports = (managerId: string | null, depth = 0) => {
    const reports = children.get(managerId);
    if (!reports?.length) return null;
    return (
      <ul className={depth > 0 && depth <= 6 ? "ml-1 mt-1.5 grid gap-1.5 border-l border-cyan-300/25 pl-2.5" : "grid gap-1.5"}>
        {reports.map((agent) => {
          const member = members.get(agent.agentId);
          const department = member?.departmentId ? departments.get(member.departmentId) : null;
          return (
            <li key={agent.agentId}>
              <div className="rounded border border-white/10 bg-white/5 px-2 py-1.5">
                <div className="break-words text-sm text-slate-100">{agent.name}</div>
                <div className="break-words text-xs text-slate-400">
                  {[member?.role, department?.name, department?.leadId === agent.agentId ? t("Department lead") : ""]
                    .filter(Boolean).join(" · ") || t("Unassigned")}
                </div>
              </div>
              {renderReports(agent.agentId, depth + 1)}
            </li>
          );
        })}
      </ul>
    );
  };
  return <section className="grid gap-2" aria-label={t("Reporting chart")}>{renderReports(null)}</section>;
}

export function OrganizationPanel({ organization, agents, deskAgentIds, desks, deskAssignments, onSaveOrganization, onSaveDeskAssignments }: Props) {
  const [draft, setDraft] = useState(organization);
  const [editing, setEditing] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [newDepartment, setNewDepartment] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<ReturnType<typeof planDeskAllocation> & { basis: string }>();
  const submitting = useRef(false);
  const roster = useMemo(() => [...agents].sort((a, b) => a.name.localeCompare(b.name) || a.agentId.localeCompare(b.agentId)), [agents]);
  const agentId = roster.some((agent) => agent.agentId === selectedAgentId) ? selectedAgentId : (roster[0]?.agentId ?? "");
  const member = getOrganizationMember(draft, agentId);
  const agentNames = new Map(roster.map((agent) => [agent.agentId, agent.name]));
  const allocationAgents = roster.filter((agent) => deskAgentIds.has(agent.agentId));
  const basis = JSON.stringify([organization.revision, desks, allocationAgents.map((agent) => agent.agentId),
    Object.entries(deskAssignments).sort(([a], [b]) => a.localeCompare(b))]);
  const previewCurrent = preview?.basis === basis;
  const normalizedDraft = parseOfficeOrganization(draft);

  function addDepartment() {
    const name = newDepartment.trim();
    if (!name || draft.departments.some((department) => department.name.trim().toLowerCase() === name.toLowerCase())) {
      setError(t("Enter a unique department name."));
      return;
    }
    if (draft.departments.length >= MAX_DEPARTMENTS) return;
    const id = randomUUID();
    setDraft((current) => ({ ...current, departments: [...current.departments, { id, name, leadId: null }] }));
    setNewDepartment("");
    setError("");
  }

  async function save(change: () => Promise<void>, success: string) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await change();
      setStatus(success);
    } catch (reason) {
      setError(reason instanceof Error ? tError(reason.message) : t("Studio could not save the change."));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 p-3 text-slate-100">
      {error && <p role="alert" className="rounded border border-rose-400/30 p-2 text-sm text-rose-200">{error}</p>}
      {status && <p role="status" className="text-sm text-emerald-200">{status}</p>}
      <section className="grid gap-3" aria-label={t("Organization")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{t("Organization")}</h2>
          {!editing && <button type="button" className={button} onClick={() => {
            setDraft(organization); setEditing(true); setPreview(undefined); setStatus(""); setError("");
          }}>{t("Edit organization")}</button>}
        </div>
        <p className="text-xs text-slate-400">{t("Departments and reporting lines organize Studio profiles. Gateway permissions are managed separately.")}</p>
        {editing ? <>
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            {draft.departments.map((department, index) => {
              const update = (patch: Partial<Pick<typeof department, "name" | "leadId">>) => setDraft((current) => ({
                ...current,
                departments: current.departments.map((entry) => entry.id === department.id ? { ...entry, ...patch } : entry),
              }));
              return <div key={department.id} className="grid gap-2 rounded-md border border-white/10 p-2">
                <label className={field}>{t("Department {number} name", { number: index + 1 })}
                  <input className={input} value={department.name} maxLength={MAX_ORGANIZATION_LABEL}
                    onChange={(event) => update({ name: event.target.value })} />
                </label>
                <label className={field}>{t("Department {number} lead", { number: index + 1 })}
                  <select className={input} value={department.leadId ?? ""}
                    onChange={(event) => update({ leadId: event.target.value || null })}>
                    <option value="">{t("No lead")}</option>
                    {department.leadId && !agentNames.has(department.leadId) &&
                      <option value={department.leadId}>{t("Unavailable profile")}</option>}
                    {roster.filter((agent) => getOrganizationMember(draft, agent.agentId).departmentId === department.id)
                      .map((agent) => <option key={agent.agentId} value={agent.agentId}>{agent.name}</option>)}
                  </select>
                </label>
                <button className={`${button} justify-self-start`} type="button"
                  onClick={() => setDraft((current) => removeOrganizationDepartment(current, department.id))}>
                  {t("Remove department")}
                </button>
              </div>;
            })}
            <label className={field}>{t("New department")}
              <input className={input} value={newDepartment} maxLength={MAX_ORGANIZATION_LABEL}
                onChange={(event) => setNewDepartment(event.target.value)} />
            </label>
            <button type="button" className={`${button} justify-self-start`} onClick={addDepartment}
              disabled={!newDepartment.trim() || draft.departments.length >= MAX_DEPARTMENTS}>{t("Add department")}</button>
            {agentId && <div className="grid gap-2 border-t border-white/10 pt-3">
              <label className={field}>{t("Profile")}
                <select className={input} value={agentId} onChange={(event) => setSelectedAgentId(event.target.value)}>
                  {roster.map((agent) => <option key={agent.agentId} value={agent.agentId}>{agent.name}</option>)}
                </select>
              </label>
              <label className={field}>{t("Department")}
                <select className={input} value={member.departmentId ?? ""} onChange={(event) => {
                  const departmentId = event.target.value || null;
                  setDraft((current) => updateOrganizationMember(current, agentId, { departmentId }));
                }}>
                  <option value="">{t("No department")}</option>
                  {draft.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                </select>
              </label>
              <label className={field}>{t("Role")}
                <input className={input} maxLength={MAX_ORGANIZATION_LABEL} value={member.role} onChange={(event) => {
                  const role = event.target.value;
                  setDraft((current) => updateOrganizationMember(current, agentId, { role }));
                }} />
              </label>
              <label className={field}>{t("Reports to")}
                <select className={input} value={member.managerId ?? ""} onChange={(event) => {
                  const managerId = event.target.value || null;
                  setDraft((current) => updateOrganizationMember(current, agentId, { managerId }));
                }}>
                  <option value="">{t("No manager")}</option>
                  {member.managerId && !agentNames.has(member.managerId) &&
                    <option value={member.managerId}>{t("Unavailable profile")}</option>}
                  {roster.filter((agent) => agent.agentId !== agentId).map((agent) =>
                    <option key={agent.agentId} value={agent.agentId}
                      disabled={wouldCreateReportingCycle(draft.members, agentId, agent.agentId)}>{agent.name}</option>)}
                </select>
              </label>
            </div>}
          </fieldset>
          {!normalizedDraft && <p className="text-xs text-amber-200">{t("Use a unique, nonempty name for each department.")}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy || !normalizedDraft || draft.revision !== organization.revision} onClick={() => {
              if (normalizedDraft) void save(async () => { await onSaveOrganization(normalizedDraft); setEditing(false); }, t("Organization saved."));
            }}>{t("Save organization")}</button>
            <button type="button" className={button} disabled={busy} onClick={() => {
              setEditing(false); setError(""); setNewDepartment("");
            }}>{t("Cancel changes")}</button>
          </div>
        </> : (roster.length ? <ReportingChart agents={roster} organization={organization} /> :
          <p className="text-sm text-slate-400">{t("No local profiles.")}</p>)}
      </section>
      {!editing && <section className="grid gap-2 border-t border-white/10 pt-3" aria-label={t("Desk allocation")}>
        <h2 className="font-semibold">{t("Automatic desk allocation")}</h2>
        <p className="text-xs text-slate-400">{t("Uses open desks in Standard 3D and groups profiles by department and role. Existing desk assignments take priority.")}</p>
        {desks === null && <p className="text-xs text-amber-200">{t("Open Standard 3D and finish saving the layout to preview desk assignments.")}</p>}
        <button type="button" className={`${button} justify-self-start`} disabled={busy || desks === null || !allocationAgents.length}
          onClick={() => {
            if (desks === null) return;
            setStatus(""); setError("");
            setPreview({ ...planDeskAllocation({ desks, agents: allocationAgents, assignments: deskAssignments, organization }), basis });
          }}>{t("Preview desk assignments")}</button>
        {preview && !previewCurrent && <p className="text-xs text-amber-200">{t("The office or organization changed. Preview the assignments again.")}</p>}
        {preview && previewCurrent && <>
          {preview.placements.length > 0 ? <ul className="grid gap-1 rounded border border-white/10 p-2 text-sm">
            {preview.placements.map((entry) => <li key={entry.deskUid} className="flex justify-between gap-3">
              <span>{agentNames.get(entry.agentId)}</span><span className="shrink-0 text-slate-400">{t("Desk {number}", { number: entry.deskNumber })}</span>
            </li>)}
          </ul> : <p className="text-sm text-slate-400">{t("No new desk assignments available.")}</p>}
          {preview.unassigned.length > 0 && <p className="break-words text-xs text-amber-200">
            {t("No desk available for {names}.", { names: preview.unassigned.map((id) => agentNames.get(id)).join(", ") })}
          </p>}
          <button type="button" className={`${button} justify-self-start`} disabled={busy || !preview.placements.length} onClick={() => {
            void save(async () => {
              await onSaveDeskAssignments(preview.placements, organization.revision);
              setPreview(undefined);
            }, t("Desk assignments saved."));
          }}>{t("Confirm and save desks")}</button>
        </>}
      </section>}
    </div>
  );
}
