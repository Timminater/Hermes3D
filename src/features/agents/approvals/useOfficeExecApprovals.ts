import { useCallback, useEffect, useRef, useState } from "react";
import type { GatewayClient, GatewayStatus } from "@/lib/gateway/GatewayClient";
import { isGatewayDisconnectLikeError } from "@/lib/gateway/GatewayClient";
import type { AgentState } from "@/features/agents/state/store";
import { resolveExecApprovalEventEffects } from "./execApprovalLifecycleWorkflow";
import { resolveExecApprovalViaStudio } from "./execApprovalResolveOperation";
import { applyApprovalIngressEffects, type ApprovalPendingState } from "./execApprovalRuntimeCoordinator";
import type { ExecApprovalDecision } from "./types";

const empty: ApprovalPendingState = { approvalsByAgentId: {}, unscopedApprovals: [] };
const noPausedRuns = new Map<string, string>();

export function useOfficeExecApprovals(client: GatewayClient, status: GatewayStatus, enabled: boolean, getAgents: () => AgentState[]) {
  const [pending, setPending] = useState(empty);
  const current = useRef(pending);
  const agentsRef = useRef(getAgents);
  useEffect(() => { agentsRef.current = getAgents; }, [getAgents]);
  const replace = useCallback((next: ApprovalPendingState) => {
    current.current = next;
    setPending(next);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const offStatus = client.onStatus((next) => {
      if (next !== "connected") replace(empty);
    });
    const offEvent = client.onEvent((event) => {
      const agents = agentsRef.current();
      const approvalEffects = resolveExecApprovalEventEffects({ event, agents });
      if (!approvalEffects) return;
      const { pendingState } = applyApprovalIngressEffects({
        pendingState: current.current,
        approvalEffects,
        agents,
        pausedRunIdByAgentId: noPausedRuns,
      });
      replace(pendingState);
    });
    return () => {
      offEvent();
      offStatus();
    };
  }, [client, enabled, replace]);

  const resolve = useCallback((approvalId: string, decision: ExecApprovalDecision) => {
    if (!enabled || status !== "connected") return;
    void resolveExecApprovalViaStudio({
      client, approvalId, decision,
      getAgents: () => agentsRef.current(),
      getLatestAgent: (id) => agentsRef.current().find((agent) => agent.agentId === id) ?? null,
      getPendingState: () => current.current,
      setPendingExecApprovalsByAgentId: (next) => replace({
        ...current.current,
        approvalsByAgentId: typeof next === "function" ? next(current.current.approvalsByAgentId) : next,
      }),
      setUnscopedPendingExecApprovals: (next) => replace({
        ...current.current,
        unscopedApprovals: typeof next === "function" ? next(current.current.unscopedApprovals) : next,
      }),
      requestHistoryRefresh: () => {},
      isDisconnectLikeError: isGatewayDisconnectLikeError,
    });
  }, [client, enabled, replace, status]);
  return { pending: enabled && status === "connected" ? pending : empty, resolve };
}
