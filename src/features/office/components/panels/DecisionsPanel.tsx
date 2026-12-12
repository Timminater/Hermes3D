"use client";

import { plural, t } from "@/i18n";

import { useState } from "react";
import { ExecApprovalCard } from "@/features/agents/approvals/ExecApprovalCard";
import type { ExecApprovalDecision, PendingExecApproval } from "@/features/agents/approvals/types";
import type { AgentState } from "@/features/agents/state/store";
import type { GatewayStatus } from "@/lib/gateway/GatewayClient";

type AgentProfile = Pick<AgentState, "agentId" | "name" | "sessionKey">;

export function DecisionsPanel({
  approvals,
  agents,
  status,
  approvalsSupported,
  hiddenProfileIds,
  onResolve,
  onProfileVisibilityChange,
}: {
  approvals: readonly PendingExecApproval[];
  agents: readonly AgentProfile[];
  status: GatewayStatus;
  approvalsSupported: boolean;
  hiddenProfileIds: ReadonlySet<string>;
  onResolve: (id: string, decision: ExecApprovalDecision) => void;
  onProfileVisibilityChange: (id: string, visible: boolean) => boolean;
}) {
  const [storageError, setStorageError] = useState(false);

  return (
    <div className="grid gap-6 p-4 text-foreground">
      <section aria-labelledby="decisions-approvals-heading" className="min-w-0">
        <h2 id="decisions-approvals-heading" className="text-sm font-semibold">{t("Pending approvals")}</h2>
        <p role="status" className="mt-1 text-xs text-muted-foreground">
          {status !== "connected"
            ? t("Connect to the gateway to receive approvals.")
            : !approvalsSupported
              ? t("Approvals are unavailable on this runtime.")
              : approvals.length === 0
                ? t("No pending approvals received.")
                : plural(approvals.length, "{count} pending", "{count} pending")}
        </p>
        {approvals.length > 0 ? (
          <ul className="mt-3 grid gap-2">
            {approvals.map((approval) => {
              const agent = approval.agentId
                ? agents.find(({ agentId }) => agentId === approval.agentId)
                : approval.sessionKey
                  ? agents.find(({ sessionKey }) => sessionKey === approval.sessionKey)
                  : undefined;
              const agentLabel = agent?.name && agent.name !== agent.agentId
                ? `${agent.name} (${agent.agentId})`
                : agent?.agentId || approval.agentId || t("Unassigned");
              return (
                <li key={approval.id} className="min-w-0">
                  <ExecApprovalCard
                    approval={approval}
                    context={{
                      agent: agentLabel,
                      session: approval.sessionKey,
                    }}
                    onResolve={onResolve}
                  />
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>
      <section aria-labelledby="decisions-visibility-heading" className="min-w-0 border-t border-border pt-4">
        <h2 id="decisions-visibility-heading" className="text-sm font-semibold">{t("Office visibility")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("Choose which profiles appear on the office floor and stream in this browser.")}
        </p>
        {agents.length > 0 ? (
          <ul className="mt-3 grid gap-2">
            {agents.map(({ agentId, name }) => (
              <li key={agentId}>
                <label className="flex items-start gap-2 rounded-md border border-border p-2 text-xs">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0"
                    checked={!hiddenProfileIds.has(agentId)}
                    onChange={(event) => {
                      setStorageError(!onProfileVisibilityChange(agentId, event.target.checked));
                    }}
                  />
                  <span className="min-w-0 wrap-anywhere">
                    {t("Show {profile}", { profile: name || agentId })}
                    {name && name !== agentId ? <span className="block text-muted-foreground">{agentId}</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">{t("No profiles loaded.")}</p>
        )}
        {storageError ? (
          <p role="alert" className="ui-alert-danger mt-2 rounded-md px-2 py-1 text-xs">
            {t("Could not save office visibility in this browser.")}
          </p>
        ) : null}
      </section>
    </div>
  );
}
