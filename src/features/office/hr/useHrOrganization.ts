"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t } from "@/i18n";
import type { DeskPlacement, OfficeDesk } from "@/features/office/organization/deskAllocation";
import type { OfficeOrganization } from "@/features/office/organization/organizationState";
import { planHrDesks, planHrOrganization, type HrOrganizationEmployee } from "./hrOrganization";

const EMPTY_IDS: readonly string[] = [];

export function useHrOrganization({ scope, isCurrent, employees, dismissedAgentIds = EMPTY_IDS,
  organization, reloadOrganization, saveOrganization, desks, deskAgentIds, assignments, saveDesks }: {
  scope: object | null;
  isCurrent: () => boolean;
  employees: readonly HrOrganizationEmployee[] | null;
  dismissedAgentIds?: readonly string[];
  organization: OfficeOrganization;
  reloadOrganization: () => void;
  saveOrganization: (next: OfficeOrganization) => Promise<void>;
  desks: readonly OfficeDesk[] | null;
  deskAgentIds: ReadonlySet<string>;
  assignments: Readonly<Record<string, string>> | null;
  saveDesks: (placements: DeskPlacement[], revision: number, releases: Record<string, string>) => Promise<void>;
}) {
  const [syncScope, setSyncScope] = useState<object | null>(null);
  const [errorRecord, setErrorRecord] = useState<{ scope: object; message: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const lastAttempt = useRef<{ scope: object; basis: string } | null>(null);
  const saving = useRef(false);
  const plan = useMemo(() => scope && employees ? planHrOrganization(organization, employees, { dismissedAgentIds }) : null,
    [dismissedAgentIds, employees, organization, scope]);
  const deskPlan = useMemo(() => {
    if (!plan || !assignments || !employees) return null;
    const releases = Object.fromEntries(Object.entries(assignments).filter(([, agentId]) => plan.dismissed.has(agentId)));
    const remaining = Object.fromEntries(Object.entries(assignments).filter(([deskUid]) => !Object.hasOwn(releases, deskUid)));
    const blockedAgentIds = new Set([...plan.conflicts, ...plan.blocked].map(({ agentId }) => agentId));
    const allocation = desks ? planHrDesks({ desks, agents: deskAgentIds, assignments: remaining, organization,
      employees, blockedAgentIds }) : { placements: [], unassigned: [] };
    return { ...allocation, releases };
  }, [assignments, deskAgentIds, desks, employees, organization, plan]);

  const run = useCallback(async (save: () => Promise<void>) => {
    if (!scope || !isCurrent() || saving.current) return;
    saving.current = true;
    setSyncScope(scope);
    setErrorRecord(null);
    try {
      await save();
    } catch (reason) {
      if (isCurrent()) setErrorRecord({ scope, message: reason instanceof Error ? reason.message : t("Studio could not sync HR.") });
    } finally {
      saving.current = false;
      setSyncScope(null);
    }
  }, [isCurrent, scope]);

  const nextOrganization = plan?.organization;
  useEffect(() => {
    if (!scope || syncScope || saving.current || !isCurrent() || !nextOrganization) return;
    const changedOrganization = nextOrganization !== organization;
    const hasDeskChanges = deskPlan && (deskPlan.placements.length > 0 || Object.keys(deskPlan.releases).length > 0);
    if (!changedOrganization && !hasDeskChanges) return;
    const basis = JSON.stringify([retry, organization.revision, changedOrganization ? nextOrganization : deskPlan]);
    if (lastAttempt.current?.scope === scope && lastAttempt.current.basis === basis) return;
    lastAttempt.current = { scope, basis };
    void run(() => changedOrganization ? saveOrganization(nextOrganization) :
      saveDesks(deskPlan!.placements, organization.revision, deskPlan!.releases));
  }, [deskPlan, isCurrent, nextOrganization, organization, retry, run, saveDesks, saveOrganization, scope, syncScope]);

  const useHrAssignments = useCallback(() => {
    if (!employees || !plan?.conflicts.length) return;
    const approved = planHrOrganization(organization, employees, { applyHrValues: true, dismissedAgentIds });
    if (approved.organization !== organization) void run(() => saveOrganization(approved.organization));
  }, [dismissedAgentIds, employees, organization, plan, run, saveOrganization]);

  return {
    syncing: syncScope === scope && scope !== null,
    conflicts: plan?.conflicts ?? [],
    blocked: plan?.blocked ?? [],
    unassigned: deskPlan?.unassigned ?? [],
    error: errorRecord?.scope === scope ? errorRecord.message : null,
    useHrAssignments,
    retry: () => {
      reloadOrganization();
      setRetry((value) => value + 1);
    },
  };
}
