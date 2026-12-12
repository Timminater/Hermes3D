"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { loadReadOnlyAgentRoster } from "@/features/agents/operations/agentFleetHydration";
import { createGatewayRuntimeEventHandler } from "@/features/agents/state/gatewayRuntimeEventHandler";
import { useAgentStore } from "@/features/agents/state/store";
import { useRemoteOfficeLayout } from "@/features/office/hooks/useRemoteOfficeLayout";
import { useOfficeProfileVisibility } from "@/features/office/hooks/useOfficeProfileVisibility";
import { useRemoteOfficePresence } from "@/features/office/hooks/useRemoteOfficePresence";
import { useSharedOfficePreferences } from "@/features/office/hooks/useSharedOfficePreferences";
import { filterOfficeSceneAgents, mapAgentToOffice, mapRemotePresenceAgentToOffice } from "@/features/office/officeSceneAgents";
import { RetroOffice3D } from "@/features/retro-office/RetroOffice3D";
import type { StreamOutputConfig } from "@/features/retro-office/core/streamOutput";
import { useStudioOfficePreference } from "@/hooks/useStudioOfficePreference";
import { isGatewayDisconnectLikeError } from "@/lib/gateway/GatewayClient";
import { getOfficeFloor } from "@/lib/office/floors";
import { useRuntimeConnection } from "@/lib/runtime/useRuntimeConnection";
import { createStudioSettingsCoordinator } from "@/lib/studio/coordinator";
import { resolveDeskAssignments } from "@/lib/studio/settings";

const ROSTER_REFRESH_MIN_INTERVAL_MS = 3000;

export function OfficeStreamScreen({ config }: { config: StreamOutputConfig }) {
  const [settingsCoordinator] = useState(createStudioSettingsCoordinator);
  const { client, gatewayUrl, status } = useRuntimeConnection(settingsCoordinator, { readOnly: true });
  const { hiddenProfileIds } = useOfficeProfileVisibility(gatewayUrl);
  const { state, dispatch, hydrateAgents } = useAgentStore();
  const agentsRef = useRef(state.agents);
  const [deskAssignments, setDeskAssignments] = useState<Record<string, string>>({});
  const { preferences } = useSharedOfficePreferences();
  const [cameraReset, setCameraReset] = useState(0);
  const { remoteOfficeEnabled, remoteOfficeSourceKind, remoteOfficePresenceUrl, remoteOfficeGatewayUrl } =
    useStudioOfficePreference({ gatewayUrl, settingsCoordinator });
  const { snapshot: remotePresence } = useRemoteOfficePresence({
    enabled: remoteOfficeEnabled,
    sourceKind: remoteOfficeSourceKind,
    presenceUrl: remoteOfficePresenceUrl,
    gatewayUrl: remoteOfficeGatewayUrl,
    readOnly: true,
  });
  const { snapshot: remoteLayout } = useRemoteOfficeLayout({
    enabled: remoteOfficeEnabled,
    presenceUrl: remoteOfficePresenceUrl,
  });

  useEffect(() => {
    agentsRef.current = state.agents;
  }, [state.agents]);

  useEffect(() => {
    const key = gatewayUrl.trim();
    if (!key) return;
    let cancelled = false;
    void settingsCoordinator.loadSettings({ maxAgeMs: 30_000 }).then((settings) => {
      if (!cancelled) setDeskAssignments(settings ? resolveDeskAssignments(settings, key) : {});
    }).catch(() => {
      if (!cancelled) setDeskAssignments({});
    });
    return () => { cancelled = true; };
  }, [gatewayUrl, settingsCoordinator]);

  useEffect(() => {
    if (status !== "connected") return;
    let cancelled = false;
    let loading = false;
    let timer: number | undefined;
    let lastRefresh = -Infinity;
    let refreshRequested = false;

    function requestRefresh() {
      refreshRequested = true;
      if (cancelled || loading || timer !== undefined) return;
      const remaining = Math.max(0, lastRefresh + ROSTER_REFRESH_MIN_INTERVAL_MS - performance.now());
      timer = window.setTimeout(() => {
        timer = undefined;
        void refreshRoster();
      }, Math.ceil(remaining));
    }

    async function refreshRoster() {
      loading = true;
      refreshRequested = false;
      lastRefresh = performance.now();
      try {
        const seeds = await loadReadOnlyAgentRoster({
          client,
          gatewayUrl,
          loadStudioSettings: () => settingsCoordinator.loadSettings({ maxAgeMs: 30_000 }),
        });
        if (!cancelled) hydrateAgents(seeds);
      } catch (error) {
        if (!cancelled && !isGatewayDisconnectLikeError(error)) {
          console.warn("Could not load the stream roster.", error);
        }
      } finally {
        loading = false;
        if (refreshRequested) requestRefresh();
      }
    }

    const eventHandler = createGatewayRuntimeEventHandler({
      getStatus: () => status,
      getAgents: () => agentsRef.current,
      dispatch,
      queueLivePatch: (agentId, patch) => dispatch({ type: "updateAgent", agentId, patch }),
      clearPendingLivePatch: () => {},
      loadSummarySnapshot: async () => requestRefresh(),
      requestHistoryRefresh: () => {},
      refreshHeartbeatLatestUpdate: () => {},
      bumpHeartbeatTick: () => {},
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
      isDisconnectLikeError: isGatewayDisconnectLikeError,
      updateSpecialLatestUpdate: () => {},
    });
    const unsubscribe = client.onEvent(eventHandler.handleEvent);
    const unsubscribeGap = client.onGap(requestRefresh);
    requestRefresh();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      unsubscribe();
      unsubscribeGap();
      eventHandler.dispose();
    };
  }, [client, dispatch, gatewayUrl, hydrateAgents, settingsCoordinator, status]);

  useEffect(() => {
    const resetCamera = (event: KeyboardEvent) => {
      if (event.code !== "KeyR" || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      setCameraReset((value) => value + 1);
    };
    window.addEventListener("keydown", resetCamera);
    return () => window.removeEventListener("keydown", resetCamera);
  }, []);

  const agents = useMemo(() => filterOfficeSceneAgents(
    state.agents.map((agent) => mapAgentToOffice(status === "connected"
      ? agent
      : { ...agent, status: "idle", runId: null })),
    (remotePresence?.agents ?? []).map(mapRemotePresenceAgentToOffice),
    hiddenProfileIds,
  ), [hiddenProfileIds, remotePresence, state.agents, status]);

  return (
    <RetroOffice3D
      agents={agents}
      readOnly
      streamOutput={config}
      officeCenterSignal={cameraReset}
      storageNamespace={getOfficeFloor().id}
      sharedFurniture={preferences?.furniture}
      deskAssignmentByDeskUid={deskAssignments}
      remoteOfficeEnabled={remoteOfficeEnabled}
      remoteLayoutSnapshot={remoteLayout}
    />
  );
}
