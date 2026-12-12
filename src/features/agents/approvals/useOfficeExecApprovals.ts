import { useCallback, useEffect, useRef, useState } from "react";
import type { GatewayClient, GatewayStatus } from "@/lib/gateway/GatewayClient";
import { isGatewayDisconnectLikeError } from "@/lib/gateway/GatewayClient";
import type { AgentState } from "@/features/agents/state/store";
import { resolveExecApprovalEventEffects } from "./execApprovalLifecycleWorkflow";
import { resolveExecApprovalViaStudio } from "./execApprovalResolveOperation";
import {
  applyApprovalIngressEffects,
  derivePendingApprovalPruneDelayMs,
  prunePendingApprovalState,
  type ApprovalPendingState,
} from "./execApprovalRuntimeCoordinator";
import { findPendingApprovalById } from "./pendingStore";
import type { ExecApprovalDecision } from "./types";

const empty: ApprovalPendingState = { approvalsByAgentId: {}, unscopedApprovals: [] };
const noPausedRuns = new Map<string, string>();

export function useOfficeExecApprovals(client: GatewayClient, status: GatewayStatus, enabled: boolean, getAgents: () => AgentState[]) {
  const [pending, setPending] = useState(empty);
  const current = useRef(pending);
  const connectionGeneration = useRef(0);
  const agentsRef = useRef(getAgents);
  useEffect(() => { agentsRef.current = getAgents; }, [getAgents]);
  const replace = useCallback((next: ApprovalPendingState) => {
    current.current = next;
    setPending(next);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const offStatus = client.onStatus((next) => {
      if (next !== "connected") {
        connectionGeneration.current += 1;
        replace(empty);
      }
    });
    const offEvent = client.onEvent((event) => {
      const agents = agentsRef.current();
      const approvalEffects = resolveExecApprovalEventEffects({ event, agents });
      if (!approvalEffects) return;
      const request = approvalEffects.scopedUpserts[0]?.approval ?? approvalEffects.unscopedUpserts[0];
      if (request) {
        if (request.expiresAtMs <= Date.now()) return;
        const existing = findPendingApprovalById(current.current, request.id);
        if (existing && existing.createdAtMs >= request.createdAtMs) return;
      }
      const { pendingState } = applyApprovalIngressEffects({
        pendingState: current.current,
        approvalEffects,
        agents,
        pausedRunIdByAgentId: noPausedRuns,
      });
      replace(pendingState);
    });
    return () => {
      connectionGeneration.current += 1;
      replace(empty);
      offEvent();
      offStatus();
    };
  }, [client, enabled, replace]);

  useEffect(() => {
    const delay = derivePendingApprovalPruneDelayMs({
      pendingState: pending, nowMs: Date.now(), graceMs: 0,
    });
    if (delay === null) return;
    // The existing prune helper retains an expiry equal to its cutoff.
    const timer = window.setTimeout(() => {
      replace(prunePendingApprovalState({
        pendingState: current.current, nowMs: Date.now(), graceMs: 0,
      }).pendingState);
    }, Math.min(delay + 1, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [pending, replace]);

  const resolve = useCallback((approvalId: string, decision: ExecApprovalDecision) => {
    if (!enabled || status !== "connected") return;
    const generation = connectionGeneration.current;
    const isCurrent = () => generation === connectionGeneration.current;
    void resolveExecApprovalViaStudio({
      client, approvalId, decision,
      getAgents: () => isCurrent() ? agentsRef.current() : [],
      getLatestAgent: (id) => isCurrent()
        ? agentsRef.current().find((agent) => agent.agentId === id) ?? null
        : null,
      getPendingState: () => current.current,
      setPendingExecApprovalsByAgentId: (next) => {
        if (!isCurrent()) return;
        replace({
          ...current.current,
          approvalsByAgentId: typeof next === "function" ? next(current.current.approvalsByAgentId) : next,
        });
      },
      setUnscopedPendingExecApprovals: (next) => {
        if (!isCurrent()) return;
        replace({
          ...current.current,
          unscopedApprovals: typeof next === "function" ? next(current.current.unscopedApprovals) : next,
        });
      },
      requestHistoryRefresh: () => {},
      isDisconnectLikeError: isGatewayDisconnectLikeError,
    });
  }, [client, enabled, replace, status]);
  return { pending: enabled && status === "connected" ? pending : empty, resolve };
}
