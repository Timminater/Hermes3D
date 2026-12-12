"use client";

import type { ReactNode } from "react";
import { plural, t, tError } from "@/i18n";
import { Armchair, Building2, MessageSquare } from "lucide-react";
import type { HrOrganizationEmployee } from "./hrOrganization";
import type { useHrOrganization } from "./useHrOrganization";

export function HrOffice({ manager, managerDesk, onOpenManager, onOpenOrganization, organization, children }: {
  manager?: HrOrganizationEmployee;
  managerDesk?: number;
  onOpenManager?: () => void;
  onOpenOrganization: () => void;
  organization: ReturnType<typeof useHrOrganization>;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 text-slate-100">
      <section aria-label={t("HR workspace")} className="m-3 grid gap-3 rounded-xl border border-emerald-300/25 bg-gradient-to-br from-emerald-950/75 to-slate-950 p-3 sm:p-4">
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-lg border border-emerald-300/25 bg-emerald-300/10 text-emerald-200">
            <Building2 size={20} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-emerald-50">{t("Human Resources")}</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-emerald-100/70">{t("Manage staffing and employee development across the office.")}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/20 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Armchair size={16} className="shrink-0 text-emerald-200/80" aria-hidden="true" />
            <div className="min-w-0">
              <div className="break-words text-sm text-emerald-50">{manager?.name ?? t("HR Manager")}</div>
              {managerDesk !== undefined && <div className="text-xs text-emerald-100/65">{t("Standard office · Desk {number}", { number: managerDesk })}</div>}
            </div>
          </div>
          <button type="button" className="ui-btn-secondary inline-flex min-h-9 items-center gap-1.5 px-2.5 text-xs disabled:opacity-45"
            disabled={!onOpenManager} onClick={onOpenManager}>
            <MessageSquare size={13} aria-hidden="true" />{" "}{t("Chat with HR Manager")}
          </button>
        </div>
        <button type="button" className="justify-self-start text-xs font-medium text-emerald-200 underline underline-offset-2 hover:text-emerald-50"
          onClick={onOpenOrganization}>{t("View organization and desks")}</button>
      </section>
      {(organization.conflicts.length > 0 || organization.error || organization.blocked.length > 0 ||
        organization.unassigned.length > 0 || organization.syncing) && (
        <section aria-label={t("HR organization sync")} className="mx-3 mb-3 space-y-2 rounded-lg border border-white/15 bg-slate-900 p-3 text-xs">
          <h3 className="text-sm font-semibold">{t("Organization sync")}</h3>
          {organization.syncing && <p role="status" className="text-slate-300">{t("Saving HR changes to Studio…")}</p>}
          {organization.error && <div className="space-y-2">
            <p role="alert" className="text-rose-200">{tError(organization.error)}</p>
            <button type="button" className="ui-btn-secondary px-2 py-1" disabled={organization.syncing}
              onClick={organization.retry}>{t("Retry sync")}</button>
          </div>}
          {organization.conflicts.length > 0 && <>
            <p className="text-slate-300">{t("Review differences between Studio and HR before applying these changes.")}</p>
            <ul className="grid gap-1 text-slate-200">
              {organization.conflicts.map(({ agentId, name, field, studio, hr }) => (
                <li className="break-words" key={`${agentId}:${field}`}>{name} · {t(field)} · {studio} → {hr}</li>
              ))}
            </ul>
            <button type="button" className="ui-btn-secondary px-2 py-1" disabled={organization.syncing}
              onClick={organization.useHrAssignments}>{t("Apply HR assignments")}</button>
          </>}
          {organization.blocked.length > 0 && <p className="break-words text-amber-200">
            {t("Studio organization limits prevent syncing {names}.", { names: organization.blocked.map(({ name }) => name).join(", ") })}
          </p>}
          {organization.unassigned.length > 0 && <p className="text-amber-200">
            {plural(organization.unassigned.length, "One HR profile is waiting for a free desk.", "{count} HR profiles are waiting for free desks.")}
          </p>}
        </section>
      )}
      {children}
    </div>
  );
}
