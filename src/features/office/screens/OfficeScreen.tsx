"use client";

import { plural, t, tError } from "@/i18n";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { MessageSquare, ChevronDown, ChevronLeft, ChevronRight, Mic } from "lucide-react";
import { RetroOffice3D } from "@/features/retro-office/RetroOffice3D";
import { DepartmentFloor3D } from "@/features/retro-office/scene/DepartmentFloor3D";
import { loadOfficeLayout, saveOfficeLayout } from "@/features/retro-office/core/courtyardPersistence";
import type { OfficeLayout } from "@/features/retro-office/core/courtyardLayout";
import { buildDepartmentFloorViews, GROUND_FLOOR_ID } from "@/features/office/organization/departmentFloorViews";
import { OfficeFloorMenu, OfficeFloorPicker } from "@/features/office/components/OfficeFloorPicker";
import { filterOfficeSceneAgents, mapAgentToOffice, mapRemotePresenceAgentToOffice } from "@/features/office/officeSceneAgents";
import type { OfficeAgent } from "@/features/retro-office/core/types";
import { PixelOffice2D } from "@/features/pixel-office/PixelOffice2D";
import {
  resolveInitialOfficeRenderMode,
  saveOfficeRenderMode,
  type OfficeRenderMode,
} from "@/features/office/renderMode";
import { shouldIgnoreOfficeShortcut } from "@/lib/isTypingTarget";
import { useSharedOfficePreferences } from "@/features/office/hooks/useSharedOfficePreferences";
import type { FurnitureItem } from "@/features/retro-office/core/types";
import { GatewayConnectScreen } from "@/features/agents/components/GatewayConnectScreen";
import { useAgentStore, type AgentState } from "@/features/agents/state/store";
import {
  buildAgentMainSessionKey,
  type EventFrame,
  isSameSessionKey,
  parseAgentIdFromSessionKey,
} from "@/lib/gateway/GatewayClient";
import { useRuntimeConnection } from "@/lib/runtime/useRuntimeConnection";
import {
  createStudioSettingsCoordinator,
  type StudioSettingsLoadOptions,
} from "@/lib/studio/coordinator";
import {
  normalizeGatewayKey,
  resolveDeskAssignments,
  resolveOfficePreferencePublic,
} from "@/lib/studio/settings";
import {
  createGatewayAgent,
  renameGatewayAgent,
} from "@/lib/gateway/agentConfig";
import {
  runStudioBootstrapLoadOperation,
  executeStudioBootstrapLoadCommands,
} from "@/features/agents/operations/studioBootstrapOperation";
import { isGatewayDisconnectLikeError } from "@/lib/gateway/GatewayClient";
import { useOfficeExecApprovals } from "@/features/agents/approvals/useOfficeExecApprovals";
import { DecisionsPanel } from "@/features/office/components/panels/DecisionsPanel";
import { useOfficeProfileVisibility } from "@/features/office/hooks/useOfficeProfileVisibility";
import { ProfileHealthPanel } from "@/features/office/components/panels/ProfileHealthPanel";
import { resolveAgentsListFromHelloSnapshot } from "@/features/agents/operations/agentFleetHydration";
import { applySessionSettingMutation } from "@/features/agents/state/sessionSettingsMutations";
import { createGatewayRuntimeEventHandler } from "@/features/agents/state/gatewayRuntimeEventHandler";
import {
  buildHistoryLines,
  classifyGatewayEventKind,
  isReasoningRuntimeAgentStream,
  type AgentEventPayload,
  type ChatEventPayload,
  type SummaryPreviewSnapshot,
} from "@/features/agents/state/runtimeEventBridge";
import {
  extractText,
  extractThinking,
  extractToolLines,
  isHeartbeatPrompt,
  stripUiMetadata,
} from "@/lib/text/message-extract";
import { resolveOfficeIntentSnapshot } from "@/lib/office/deskDirectives";
import { AgentChatPanel } from "@/features/agents/components/AgentChatPanel";
import { useMobileChatMode, useMobileChatViewport } from "@/hooks/useMobileChatViewport";
import {
  RemoteAgentChatPanel,
  type RemoteAgentChatMessage,
} from "@/features/office/components/RemoteAgentChatPanel";
import { useOfficeFloorRuntimePersistence } from "@/features/office/hooks/useOfficeFloorRuntimePersistence";
import {
  type RuntimeAgentMessageMode,
} from "@/lib/runtime/agentMessaging";
import {
  DEFAULT_ACTIVE_FLOOR_ID,
  getOfficeFloor,
  type FloorId,
} from "@/lib/office/floors";
import {
  AgentEditorModal,
  type AgentEditorSection,
} from "@/features/agents/components/AgentEditorModal";
import { AgentCreateWizardModal } from "@/features/agents/components/AgentCreateWizardModal";
import type { AgentIdentityValues } from "@/features/agents/components/AgentIdentityFields";
import { useChatInteractionController } from "@/features/agents/operations/useChatInteractionController";
import {
  applyCreateAgentBootstrapPermissions,
  CREATE_AGENT_DEFAULT_PERMISSIONS,
} from "@/features/agents/operations/createAgentBootstrapOperation";
import {
  deleteAgentRecordViaStudio,
  deleteAgentViaStudio,
  trashAgentStateViaStudio,
} from "@/features/agents/operations/deleteAgentOperation";
import { planAgentSettingsMutation } from "@/features/agents/operations/agentSettingsMutationWorkflow";
import {
  executeHistorySyncCommands,
  runHistorySyncOperation,
} from "@/features/agents/operations/historySyncOperation";
import {
  buildQueuedMutationBlock,
  runAgentConfigMutationLifecycle,
  runCreateAgentMutationLifecycle,
  type CreateAgentBlockState,
} from "@/features/agents/operations/mutationLifecycleWorkflow";
import { useConfigMutationQueue } from "@/features/agents/operations/useConfigMutationQueue";
import {
  RUNTIME_SYNC_DEFAULT_HISTORY_LIMIT,
  RUNTIME_SYNC_MAX_HISTORY_LIMIT,
} from "@/features/agents/operations/runtimeSyncControlWorkflow";
import {
  TRANSCRIPT_V2_ENABLED,
  logTranscriptDebugMetric,
} from "@/features/agents/state/transcript";
import {
  type GatewayModelChoice,
} from "@/lib/gateway/models";
import type { GatewayModelPolicySnapshot } from "@/lib/gateway/models";
import {
  createDefaultAgentAvatarProfile,
  type AgentAvatarProfile,
} from "@/lib/avatars/profile";
import {
  createEmptyPersonalityDraft,
  serializePersonalityFiles,
  type PersonalityBuilderDraft,
} from "@/lib/agents/personalityBuilder";
import { writeGatewayAgentFiles } from "@/lib/gateway/agentFiles";
import { writeNativeWizardIdentity, type CreatedNativeProfile } from "@/features/agents/operations/nativeProfileWizard";
import { randomUUID } from "@/lib/uuid";
import {
  HQSidebar,
  type HQSidebarTab,
} from "@/features/office/components/HQSidebar";
import { TeamRunPanel } from "@/features/office/components/TeamRunPanel";
import { HrOffice } from "@/features/office/hr/HrOffice";
import { KnowledgePanel } from "@/features/office/knowledge/KnowledgePanel";
import { HrPanel } from "@/features/office/hr/HrPanel";
import { HR_MANAGER_ID } from "@/features/office/hr/hrOrganization";
import { useHr } from "@/features/office/hr/useHr";
import { useHrOrganization } from "@/features/office/hr/useHrOrganization";
import { OrganizationPanel } from "@/features/office/organization/OrganizationPanel";
import { getDepartmentAgentIds } from "@/features/office/organization/organizationState";
import { useOfficeOrganization } from "@/features/office/organization/useOfficeOrganization";
import type { DeskPlacement, OfficeDesk } from "@/features/office/organization/deskAllocation";
import { CompanyBuilderModal } from "@/features/company-builder/components/CompanyBuilderModal";
import {
  buildGenerateCompanyPlanPrompt,
  buildImproveCompanyBriefPrompt,
  buildStoredCompanySnapshot,
  parseCompanyPlanFromAssistantText,
} from "@/features/company-builder/planning";
import {
  buildCompanyRolePermissionsDraft,
  resolveCompanyPlanningAgent,
  runHermesPlanningPrompt,
} from "@/features/company-builder/operations/companyBuilderGateway";
import { runCompanyBootstrapOperation } from "@/features/company-builder/operations/companyBootstrapOperation";
import type {
  CompanyBuilderInput,
  CompanyBuilderPlan,
} from "@/features/company-builder/types";
import { AnalyticsPanel } from "@/features/office/components/panels/AnalyticsPanel";
import { StationsPanel } from "@/features/office/components/panels/StationsPanel";
import { useOfficeRoomAudio } from "@/features/office/hooks/useOfficeRoomAudio";
import type { OfficeStation, OfficeStationRequest } from "@/lib/office/stations";
import { HistoryPanel } from "@/features/office/components/panels/HistoryPanel";
import { InboxPanel } from "@/features/office/components/panels/InboxPanel";
import { KanbanImmersiveScreen } from "@/features/office/screens/KanbanImmersiveScreen";
import { KanbanDisabledPanel } from "@/features/office/components/panels/KanbanDisabledPanel";
import { PlaybooksPanel } from "@/features/office/components/panels/PlaybooksPanel";
import { SkillsMarketplaceModal } from "@/features/office/components/panels/SkillsMarketplaceModal";
import { TaskBoardPanel } from "@/features/office/components/panels/TaskBoardPanel";
import { ProjectsPanel } from "@/features/office/components/panels/ProjectsPanel";
import { useOfficeProject } from "@/features/office/hooks/useOfficeProject";
import { StandupHandoffPanel } from "@/features/office/components/panels/StandupHandoffPanel";
import { JukeboxPanel } from "@/features/spotify-jukebox/components/JukeboxPanel";
import { JukeboxDisabledPanel } from "@/features/spotify-jukebox/components/JukeboxDisabledPanel";
import { executeBrowserJukeboxCommand } from "@/features/spotify-jukebox/agentBridge";
import {
  SOUNDHERMES_PLAYBACK_STARTED_EVENT_NAME,
  useJukeboxStore,
} from "@/features/spotify-jukebox/store";
import { useOfficeSkillTriggers } from "@/features/office/hooks/useOfficeSkillTriggers";
import { useRemoteOfficePresence } from "@/features/office/hooks/useRemoteOfficePresence";
import { useRemoteOfficeLayout } from "@/features/office/hooks/useRemoteOfficeLayout";
import { useOfficeSkillsMarketplace } from "@/features/office/hooks/useOfficeSkillsMarketplace";
import { useOfficeStandupController } from "@/features/office/hooks/useOfficeStandupController";
import { useLiveSubagentCounts } from "@/features/office/hooks/useLiveSubagentCounts";
import { useRunLog } from "@/features/office/hooks/useRunLog";
import { useTaskBoardController } from "@/features/office/tasks/useTaskBoardController";
import {
  OnboardingWizard,
  useOnboardingState,
} from "@/features/onboarding";
import { useFinalizedAssistantReplyListener } from "@/hooks/useFinalizedAssistantReplyListener";
import { useStudioOfficePreference } from "@/hooks/useStudioOfficePreference";
import { isRemoteOfficeAgentId } from "@/features/retro-office/core/district";
import { useStudioVoiceRepliesPreference } from "@/hooks/useStudioVoiceRepliesPreference";
import {
  useVoiceRecorder,
  type VoiceSendPayload,
} from "@/hooks/useVoiceRecorder";
import type { OfficeAudioSettingsProps } from "@/features/office/components/panels/OfficeAudioSettings";
import { useVoiceReplyPlayback } from "@/hooks/useVoiceReplyPlayback";
import {
  buildOfficeAnimationState,
  clearOfficeAnimationTriggerHold,
  createOfficeAnimationTriggerState,
  createReplaySafeUpdater,
  dropExpiredUntilEntries,
  reconcileOfficeAnimationTriggerState,
  reduceOfficeAnimationTriggerEvent,
  type OfficePhoneCallRequest,
  type OfficeTextMessageRequest,
} from "@/lib/office/eventTriggers";
import { toOfficeSpeechFeedEvent } from "@/lib/office/officeSpeech";
import { buildOfficeSkillTriggerHoldMaps } from "@/lib/office/places";
import type { MockPhoneCallScenario } from "@/lib/office/call/types";
import type { MockTextMessageScenario } from "@/lib/office/text/types";
import {
  buildOfficeDeskMonitor,
  type OfficeDeskMonitor,
} from "@/lib/office/deskMonitor";
import { getKanbanRunMonitor, type LoadKanbanRunMonitor } from "@/lib/tasks/kanbanMonitor";
import { deriveSkillReadinessState } from "@/lib/skills/presentation";
import type { StandupAgentSnapshot } from "@/lib/office/standup/types";
import type { SkillStatusEntry } from "@/lib/skills/types";

const GYM_WORKOUT_LATCH_MS = 60_000;
const MAIN_AGENT_ID = "main";
const DEMO_MAIN_SESSION_KEY = buildAgentMainSessionKey(MAIN_AGENT_ID, "main");
const createDemoMainAgentSeed = (): {
  agentId: string;
  name: string;
  runtimeName: string;
  identityName: string;
  sessionDisplayName: string;
  role: string;
  sessionKey: string;
  avatarSeed: string;
  avatarProfile: AgentAvatarProfile;
  model: string;
  thinkingLevel: string;
  toolCallingEnabled: boolean;
  showThinkingTraces: boolean;
} => ({
  agentId: MAIN_AGENT_ID,
  name: "Main",
  runtimeName: "Hermes3D Demo",
  identityName: "Main",
  sessionDisplayName: "Main",
  role: "assistant",
  sessionKey: DEMO_MAIN_SESSION_KEY,
  avatarSeed: MAIN_AGENT_ID,
  avatarProfile: createDefaultAgentAvatarProfile(MAIN_AGENT_ID),
  model: "demo/main",
  thinkingLevel: "medium",
  toolCallingEnabled: false,
  showThinkingTraces: false,
});
const MAX_HERMES_LOG_ENTRIES = 200;
const MAX_HERMES_AGENT_OUTPUT_LINES = 12;
const OFFICE_DANCE_MS = 60_000;

const getLatestUserRequestForAgent = (
  agent: AgentState,
): { text: string; requestKey: string } | null => {
  const transcriptEntries = Array.isArray(agent.transcriptEntries)
    ? agent.transcriptEntries
    : [];
  for (let index = transcriptEntries.length - 1; index >= 0; index -= 1) {
    const entry = transcriptEntries[index];
    if (!entry || entry.role !== "user") continue;
    const text = entry.text.trim();
    if (!text) continue;
    return {
      text,
      requestKey: `${agent.sessionKey}:${entry.sequenceKey}:${text}`,
    };
  }
  const fallback = agent.lastUserMessage?.trim() ?? "";
  if (!fallback) return null;
  return {
    text: fallback,
    requestKey: `${agent.sessionKey}:fallback:${fallback}`,
  };
};

type HermesLogEntry = {
  id: string;
  timestamp: string;
  eventName: string;
  eventKind: string;
  summary: string;
  role: string | null;
  messageText: string | null;
  thinkingText: string | null;
  streamText: string | null;
  toolText: string | null;
  payloadText: string;
};

type PreparedPhoneCallEntry = {
  requestKey: string;
  scenario: MockPhoneCallScenario;
};

type PreparedTextMessageEntry = {
  requestKey: string;
  scenario: MockTextMessageScenario;
};

type OfficeDeleteMutationBlockState = {
  kind: "delete-agent";
  agentId: string;
  agentName: string;
  phase: "queued" | "mutating" | "awaiting-restart";
  startedAt: number;
  sawDisconnect: boolean;
};

type PhoneCallSpeakPayload = {
  agentId: string;
  requestKey: string;
  scenario: MockPhoneCallScenario;
};

const createHermesLogEntry = (params: {
  eventName: string;
  eventKind: string;
  summary: string;
  payload?: unknown;
  role?: string | null;
  messageText?: string | null;
  thinkingText?: string | null;
  streamText?: string | null;
  toolText?: string | null;
}): HermesLogEntry => ({
  id: randomUUID(),
  timestamp: formatHermesTimestamp(Date.now()),
  eventName: params.eventName,
  eventKind: params.eventKind,
  summary: params.summary,
  role: params.role ?? null,
  messageText: params.messageText ?? null,
  thinkingText: params.thinkingText ?? null,
  streamText: params.streamText ?? null,
  toolText: params.toolText ?? null,
  payloadText: safeJsonStringify(params.payload ?? null),
});

const formatHermesTimestamp = (timestampMs: number) => {
  const date = new Date(timestampMs);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${ms}`;
};

const formatHermesValue = (value: string | null | undefined) => {
  const trimmed = value?.trim() ?? "";
  return trimmed || "-";
};

const buildPhoneCallOutputLine = (text: string) => t("[phone booth] {text}", { text });
const buildTextMessageOutputLine = (text: string) => t("[messaging booth] {text}", { text });

const buildIdentityFileDraft = (identity: AgentIdentityValues) => {
  const draft = createEmptyPersonalityDraft();
  draft.identity = {
    ...draft.identity,
    ...identity,
  };
  return serializePersonalityFiles(draft);
};

const resolveOfficeMutationGuardMessage = (guardReason?: string) => {
  if (guardReason === "not-connected") {
    return t("Connect to the gateway before changing the office fleet.");
  }
  if (guardReason === "create-block-active") {
    return t("Finish the active agent creation before starting another fleet change.");
  }
  if (guardReason === "rename-block-active") {
    return t("Finish the active rename before changing the office fleet.");
  }
  if (guardReason === "delete-block-active") {
    return t("Finish the active deletion before changing the office fleet.");
  }
  return t("The office fleet is busy right now.");
};

const PHONE_BOOTH_ASSISTANT_FALLBACK_RE =
  /\b(?:i\s+)?can(?:not|['’]t)\s+(?:place|make)\s+(?:phone\s+)?calls?\b/i;

const shouldSuppressPhoneBoothAssistantReply = (params: {
  agents: AgentState[];
  event: EventFrame;
  phoneCallByAgentId: Record<string, OfficePhoneCallRequest>;
}): boolean => {
  if (classifyGatewayEventKind(params.event.event) !== "runtime-chat") return false;
  const payload = params.event.payload as ChatEventPayload | undefined;
  if (!payload?.sessionKey) return false;
  const message =
    typeof payload.message === "object" && payload.message !== null
      ? (payload.message as Record<string, unknown>)
      : null;
  const role = typeof message?.role === "string" ? message.role : null;
  if (role !== "assistant") return false;
  const text = extractText(payload.message)?.trim() ?? "";
  if (!text || !PHONE_BOOTH_ASSISTANT_FALLBACK_RE.test(text)) return false;
  const agentId =
    params.agents.find((agent) => agent.sessionKey === payload.sessionKey)?.agentId ??
    parseAgentIdFromSessionKey(payload.sessionKey);
  if (!agentId) return false;
  return Boolean(params.phoneCallByAgentId[agentId]);
};

const safeJsonStringify = (value: unknown) => {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch (error) {
    return `[unserializable payload: ${error instanceof Error ? error.message : "unknown error"}]`;
  }
};

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const renderHermesHighlightedText = (
  value: string,
  query: string,
): ReactNode => {
  if (!query) return value;
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return value;
  const pattern = new RegExp(`(${escapeRegExp(trimmedQuery)})`, "gi");
  return value.split(pattern).map((part, index) =>
    part.toLowerCase() === trimmedQuery.toLowerCase() ? (
      <mark
        key={`${part}-${index}`}
        className="rounded bg-amber-300/25 px-0.5 text-amber-100"
      >
        {part}
      </mark>
    ) : (
      part
    ),
  );
};

const resolveMessageRole = (message: unknown) =>
  message && typeof message === "object"
    ? ((message as Record<string, unknown>).role ?? null)
    : null;

const formatHermesEventLogEntry = (event: EventFrame): HermesLogEntry => {
  const eventKind = classifyGatewayEventKind(event.event);
  const baseSummary = `seq=${event.seq ?? "-"} stateVersion=${safeJsonStringify(event.stateVersion ?? null)}`;
  let summary = baseSummary;
  let role: string | null = null;
  let messageText: string | null = null;
  let thinkingText: string | null = null;
  let streamText: string | null = null;
  let toolText: string | null = null;

  if (eventKind === "runtime-chat") {
    const payload = event.payload as ChatEventPayload | undefined;
    if (payload) {
      role =
        typeof resolveMessageRole(payload.message) === "string"
          ? String(resolveMessageRole(payload.message))
          : null;
      const text = extractText(payload.message);
      const thinking = extractThinking(payload.message ?? payload);
      const toolLines = extractToolLines(payload.message ?? payload);
      summary = `chat session=${payload.sessionKey || "-"} run=${payload.runId || "-"} state=${payload.state} role=${String(role ?? "-")} stopReason=${payload.stopReason ?? "-"} | ${baseSummary}`;
      if (text) {
        messageText = stripUiMetadata(text).trim() || text.trim();
      }
      if (thinking) {
        thinkingText = thinking.trim();
      }
      if (toolLines.length > 0) {
        toolText = toolLines.join(" | ");
      }
    }
  } else if (eventKind === "runtime-agent") {
    const payload = event.payload as AgentEventPayload | undefined;
    if (payload) {
      const data =
        payload.data && typeof payload.data === "object"
          ? (payload.data as Record<string, unknown>)
          : null;
      const phase = typeof data?.phase === "string" ? data.phase : "-";
      const text =
        typeof data?.text === "string"
          ? data.text
          : typeof data?.delta === "string"
            ? data.delta
            : "";
      const extractedThinking = extractThinking(data ?? payload);
      summary = `agent session=${payload.sessionKey || "-"} run=${payload.runId || "-"} stream=${payload.stream || "-"} phase=${phase} reasoning=${String(isReasoningRuntimeAgentStream(payload.stream ?? ""))} | ${baseSummary}`;
      if (extractedThinking) {
        thinkingText = extractedThinking.trim();
      } else if (text.trim()) {
        streamText = text.trim();
      }
    }
  }

  return createHermesLogEntry({
    eventName: event.event,
    eventKind,
    summary,
    role,
    messageText,
    thinkingText,
    streamText,
    toolText,
    payload: event.payload ?? null,
  });
};

const resolveLatestUserTextFromPreview = (
  previewResult: SummaryPreviewSnapshot | null | undefined,
  sessionKey: string,
): string | null => {
  const previews = Array.isArray(previewResult?.previews)
    ? previewResult.previews
    : [];
  const preview = previews.find((entry) => entry.key === sessionKey);
  if (!preview || !Array.isArray(preview.items)) return null;
  for (let index = preview.items.length - 1; index >= 0; index -= 1) {
    const item = preview.items[index];
    if (!item) continue;
    if (item.role === "assistant") continue;
    if (item.role === "user") {
      const text = item.text.trim();
      if (text) return text;
    }
  }
  return null;
};

type ChatHistoryResult = {
  messages?: Array<Record<string, unknown>>;
};

type SessionsListEntry = {
  key?: string;
  updatedAt?: number | null;
  origin?: { label?: string | null } | null;
};

type SessionsListResult = {
  sessions?: SessionsListEntry[];
};

type SessionsPreviewItem = {
  role?: string;
  text?: string;
};

type SessionsPreviewEntry = {
  key?: string;
  status?: string;
  items?: SessionsPreviewItem[];
};

type SessionsPreviewResult = {
  previews?: SessionsPreviewEntry[];
};

type HistoryInferenceResult = {
  inferredRunning: boolean;
  lastRole: string;
  lastText: string;
  messageCount: number;
};

type OfficeDebugRow = {
  agentId: string;
  name: string;
  storeStatus: AgentState["status"];
  runId: string | null;
  inferredRunning: boolean;
  lastRole: string;
  lastText: string;
  messageCount: number;
  detectedSessionKey: string;
  inspectedSessions: string;
  inferenceSource: string;
  at: string;
};

type OfficeFeedEvent = {
  id: string;
  name: string;
  text: string;
  ts: number;
  kind?: "status" | "reply";
};

type RemoteChatSessionState = {
  draft: string;
  mode: RuntimeAgentMessageMode;
  sending: boolean;
  handoffing: boolean;
  handoffContext: string;
  handoffDeliverables: string;
  handoffAcceptance: string;
  error: string | null;
  messages: RemoteAgentChatMessage[];
};

type ChatRosterEntry = {
  id: string;
  name: string;
  kind: "local" | "remote";
  isRunning: boolean;
  liveSubagentCount?: number;
};

const EMPTY_REMOTE_CHAT_SESSION: RemoteChatSessionState = {
  draft: "",
  mode: "direct",
  sending: false,
  handoffing: false,
  handoffContext: "",
  handoffDeliverables: "",
  handoffAcceptance: "",
  error: null,
  messages: [],
};
const MAX_REMOTE_MESSAGE_CHARS = 2_000;

const normalizeOfficeFeedText = (
  value: string | null | undefined,
  maxChars?: number,
): string => {
  const normalized = (value ?? "")
    .replace(/([.!?])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  const deduped = (normalized.match(/[^.!?]+[.!?]?/g) ?? [])
    .map((fragment) => fragment.trim())
    .filter((fragment, index, fragments) => {
      if (!fragment) return false;
      const normalizedFragment = fragment
        .toLowerCase()
        .replace(/[—–-]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return (
        fragments.findIndex((entry) => {
          const normalizedEntry = entry
            .toLowerCase()
            .replace(/[—–-]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          return normalizedEntry === normalizedFragment;
        }) === index
      );
    })
    .join(" ")
    .trim();
  const finalText = deduped || normalized;
  if (!finalText) return "";
  if (
    typeof maxChars !== "number" ||
    !Number.isFinite(maxChars) ||
    maxChars <= 0
  ) {
    return finalText;
  }
  if (finalText.length <= maxChars) return finalText;
  return `${normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
};

const resolveHistoryInference = (
  messages: Array<Record<string, unknown>>,
): HistoryInferenceResult => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const entry = messages[index];
    const role = typeof entry.role === "string" ? entry.role : "";
    if (role === "system" || role === "tool" || role === "toolResult") continue;
    const text =
      typeof entry.text === "string"
        ? entry.text.trim()
        : typeof entry.content === "string"
          ? entry.content.trim()
          : "";
    if (role === "assistant") {
      return {
        inferredRunning: false,
        lastRole: "assistant",
        lastText: text.slice(0, 120),
        messageCount: messages.length,
      };
    }
    if (role === "user") {
      const rawText = typeof entry.text === "string" ? entry.text : text;
      if (rawText && isHeartbeatPrompt(rawText)) continue;
      return {
        inferredRunning: true,
        lastRole: "user",
        lastText: rawText.slice(0, 120),
        messageCount: messages.length,
      };
    }
  }
  return {
    inferredRunning: false,
    lastRole: "none",
    lastText: "",
    messageCount: messages.length,
  };
};

const inferRunningFromAgentSessions = async (params: {
  client: {
    call: <T = unknown>(method: string, args: unknown) => Promise<T>;
  };
  agentId: string;
}): Promise<{
  inferredRunning: boolean;
  sessionKey: string;
  lastRole: string;
  lastText: string;
  messageCount: number;
  latestSessionUpdatedAtMs: number;
  inspectedSessions: string[];
  inferenceSource: string;
}> => {
  const sessionsResult = await params.client.call<SessionsListResult>(
    "sessions.list",
    {
      agentId: params.agentId,
      includeGlobal: false,
      includeUnknown: true,
      limit: 8,
    },
  );
  const sessions = (
    Array.isArray(sessionsResult.sessions) ? sessionsResult.sessions : []
  )
    .filter(
      (entry) => typeof entry.key === "string" && entry.key.trim().length > 0,
    )
    .sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))
    .slice(0, 4);
  const latestSessionUpdatedAtMs =
    typeof sessions[0]?.updatedAt === "number" &&
    Number.isFinite(sessions[0].updatedAt)
      ? sessions[0].updatedAt
      : 0;
  const inspectedSessions = sessions.map((entry) => {
    const key = entry.key?.trim() ?? "";
    const label = entry.origin?.label?.trim() ?? "";
    const updatedAt =
      typeof entry.updatedAt === "number" && Number.isFinite(entry.updatedAt)
        ? new Date(entry.updatedAt).toISOString()
        : "n/a";
    const base = label ? `${key} [${label}]` : key;
    return `${base} @${updatedAt}`;
  });
  const sessionKeys = sessions
    .map((entry) => entry.key?.trim() ?? "")
    .filter((key) => key.length > 0);

  if (sessionKeys.length > 0) {
    const previewResult = await params.client.call<SessionsPreviewResult>(
      "sessions.preview",
      {
        keys: sessionKeys,
        limit: 8,
        maxChars: 240,
      },
    );
    const previews = Array.isArray(previewResult.previews)
      ? previewResult.previews
      : [];
    for (const preview of previews) {
      const key = typeof preview.key === "string" ? preview.key.trim() : "";
      const items = Array.isArray(preview.items) ? preview.items : [];
      for (let index = items.length - 1; index >= 0; index -= 1) {
        const item = items[index];
        if (!item) continue;
        const role = typeof item.role === "string" ? item.role : "";
        const text = typeof item.text === "string" ? item.text.trim() : "";
        if (role === "system" || role === "tool" || role === "toolResult") {
          continue;
        }
        if (role === "assistant") break;
        if (role === "user") {
          if (text && isHeartbeatPrompt(text)) continue;
          return {
            inferredRunning: true,
            sessionKey: key,
            lastRole: "user",
            lastText: text.slice(0, 120),
            messageCount: items.length,
            latestSessionUpdatedAtMs,
            inspectedSessions,
            inferenceSource: "sessions.preview.user-tail",
          };
        }
      }
    }
  }

  for (const session of sessions) {
    const key = session.key?.trim() ?? "";
    if (!key) continue;
    const history = await params.client.call<ChatHistoryResult>(
      "chat.history",
      {
        sessionKey: key,
        limit: 24,
      },
    );
    const messages = Array.isArray(history.messages) ? history.messages : [];
    const inference = resolveHistoryInference(messages);
    if (inference.inferredRunning) {
      return {
        inferredRunning: true,
        sessionKey: key,
        lastRole: inference.lastRole,
        lastText: inference.lastText,
        messageCount: inference.messageCount,
        latestSessionUpdatedAtMs,
        inspectedSessions,
        inferenceSource: "chat.history.user-tail",
      };
    }
  }

  return {
    inferredRunning: false,
    sessionKey: "",
    lastRole: "assistant",
    lastText: "",
    messageCount: 0,
    latestSessionUpdatedAtMs,
    inspectedSessions,
    inferenceSource: "none",
  };
};

type OfficeScreenProps = {
  showHermesConsole?: boolean;
  initialEditMode?: boolean;
};

export function OfficeScreen({
  showHermesConsole = true,
  initialEditMode = false,
}: OfficeScreenProps) {
  // Patch Hermes Phase 2: avoid useSearchParams() at component root — it
  // suspends during hydration in Next.js dev mode and keeps the parent
  // Suspense fallback stuck on "Loading...". Use a sync useMemo so
  // debugEnabled is stable across renders (state+useEffect caused a
  // re-render cascade through downstream useCallbacks).
  const debugEnabled = useMemo(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("officeDebug") === "1";
  }, []);
  const [settingsCoordinator] = useState(() =>
    createStudioSettingsCoordinator(),
  );
  const {
    client,
    provider,
    status,
    connectPromptReady,
    gatewayUrl,
    token,
    selectedAdapterType,
    activeAdapterType,
    localGatewayDefaults,
    error: gatewayError,
    connect,
    disconnect,
    useLocalGatewayDefaults,
    setGatewayUrl,
    setToken,
    setSelectedAdapterType,
    supportsCapability,
  } =
    useRuntimeConnection(settingsCoordinator);
  const runtimeSupportsSkills = supportsCapability("skills");
  const runtimeSupportsApprovals = supportsCapability("approvals");
  const { hiddenProfileIds, setProfileVisible } = useOfficeProfileVisibility(gatewayUrl);
  const hr = useHr({ client, status, gatewayUrl });
  const hrEmployees = hr.snapshot?.employees ?? null;
  const dismissedHrAgentIds = hr.snapshot?.dismissedAgentIds;
  const unavailableHrAgentIds = useMemo(() => new Set([
    ...(hrEmployees?.filter((employee) => employee.status !== "active").map(({ agentId }) => agentId) ?? []),
    ...(dismissedHrAgentIds ?? []),
  ]), [dismissedHrAgentIds, hrEmployees]);
  const hrRosterSignature = useMemo(() => hrEmployees ? JSON.stringify(hrEmployees.map(({ agentId, status }) =>
    [agentId, status]).sort(([a], [b]) => a.localeCompare(b))) : null, [hrEmployees]);
  const hiddenSceneProfileIds = useMemo(() => unavailableHrAgentIds.size > 0
    ? new Set([...hiddenProfileIds, ...unavailableHrAgentIds]) : hiddenProfileIds,
  [hiddenProfileIds, unavailableHrAgentIds]);
  const officeOrganization = useOfficeOrganization(gatewayUrl, status === "connected", settingsCoordinator);
  const [teamDepartment, setTeamDepartment] = useState<{ key: string; id: string } | null>(null);
  const [standardDeskInventory, setStandardDeskInventory] = useState<readonly OfficeDesk[] | null>(null);
  const departmentId = teamDepartment && teamDepartment.key === officeOrganization.key &&
    officeOrganization.organization.departments.some(({ id }) => id === teamDepartment.id) ? teamDepartment.id : "";
  const departmentTeamIds = useMemo(() => departmentId
    ? getDepartmentAgentIds(officeOrganization.organization, departmentId) : undefined,
    [departmentId, officeOrganization.organization]);
  const runtimeSupportsCron = supportsCapability("cron");
  const runtimeSupportsModels = supportsCapability("models");
  const runtimeSupportsRunLifecycle = supportsCapability("runtime-agent-events");
  const monitorHello = status === "connected" ? client.getLastHello() : null;
  const loadKanbanRunMonitor = useCallback<LoadKanbanRunMonitor>((agentId, selection) => {
    if (!monitorHello?.features?.methods?.includes("tasks.runMonitor") || isRemoteOfficeAgentId(agentId)) {
      return Promise.reject(new Error(t("Native Kanban monitoring is unavailable.")));
    }
    return getKanbanRunMonitor(client, agentId, selection);
  }, [client, monitorHello]);
  const { state, dispatch, hydrateAgents, setError, setLoading } =
    useAgentStore();
  const officeRoster = useMemo(() => unavailableHrAgentIds.size > 0
    ? state.agents.filter(({ agentId }) => !unavailableHrAgentIds.has(agentId)) : state.agents,
  [state.agents, unavailableHrAgentIds]);
  const [agentsLoaded, setAgentsLoaded] = useState(false);
  const [connectionPanelOpen, setConnectionPanelOpen] = useState(false);
  const [clockTick, setClockTick] = useState(0);
  const [debugRows, setDebugRows] = useState<OfficeDebugRow[]>([]);
  const [feedEvents, setFeedEvents] = useState<OfficeFeedEvent[]>([]);
  const officeAgentCacheRef = useRef<
    Map<
      string,
      {
        agent: AgentState;
        deskHeld: boolean;
        gymHeld: boolean;
        latchedWorking: boolean;
        officeAgent: OfficeAgent;
        phoneBoothHeld: boolean;
        qaHeld: boolean;
        smsBoothHeld: boolean;
      }
    >
  >(new Map());
  const deskMonitorCacheRef = useRef<
    Map<string, { agent: AgentState; monitor: OfficeDeskMonitor }>
  >(new Map());
  const [hermesLogEntries, setHermesLogEntries] = useState<
    HermesLogEntry[]
  >([]);
  const [hermesConsoleSearch, setHermesConsoleSearch] = useState("");
  const [hermesConsoleCopyStatus, setHermesConsoleCopyStatus] = useState<
    "idle" | "copied" | "error"
  >("idle");
  const taskBoardEventHandlerRef = useRef<(event: EventFrame) => void>(() => {});
  const taskBoardRefreshRef = useRef<() => Promise<void>>(async () => {});
  const [officeTriggerState, setOfficeTriggerState] = useState(() =>
    createOfficeAnimationTriggerState(),
  );
  const prevWorkingRef = useRef<Record<string, boolean>>({});
  const prevAssistantPreviewRef = useRef<
    Record<string, { ts: number; text: string }>
  >({});
  const [runCountByAgentId, setRunCountByAgentId] = useState<
    Record<string, number>
  >({});
  const [lastSeenByAgentId, setLastSeenByAgentId] = useState<
    Record<string, number>
  >({});
  const [marketplaceGymHoldByAgentId, setMarketplaceGymHoldByAgentId] =
    useState<Record<string, boolean>>({});
  const [gymCooldownUntilByAgentId, setGymCooldownUntilByAgentId] = useState<
    Record<string, number>
  >({});
  const prevImmediateGymHoldRef = useRef<Record<string, boolean>>({});
  const [monitorAgentId, setMonitorAgentId] = useState<string | null>(null);
  const [githubReviewAgentId, setGithubReviewAgentId] = useState<string | null>(
    null,
  );
  const [qaTestingAgentId, setQaTestingAgentId] = useState<string | null>(null);
  const gatewayConfigSnapshot = useRef<GatewayModelPolicySnapshot | null>(null);
  const loadAgentsInFlightRef = useRef<Promise<void> | null>(null);
  const connectionEpochRef = useRef(0);
  const lastLoadAgentsStartedAtRef = useRef(0);
  const lastGatewayActivityAtRef = useRef(0);
  const stateRef = useRef(state);
  const officeTriggerStateRef = useRef(officeTriggerState);
  const historyInFlightRef = useRef<Set<string>>(new Set());
  const lastTransportHistoryRefreshKeyRef = useRef<Record<string, string>>({});
  const [chatOpen, setChatOpen] = useState(false);
  const mobileChat = useMobileChatMode();
  const mobileChatOpen = mobileChat && chatOpen && !debugEnabled;
  const chatViewportRef = useMobileChatViewport(mobileChatOpen);
  const [chatRosterCollapsed, setChatRosterCollapsed] = useState(false);
  const [selectedChatAgentId, setSelectedChatAgentId] = useState<string | null>(
    null,
  );
  const [remoteChatByAgentId, setRemoteChatByAgentId] = useState<
    Record<string, RemoteChatSessionState>
  >({});
  const [agentEditorAgentId, setAgentEditorAgentId] = useState<string | null>(null);
  const [agentEditorInitialSection, setAgentEditorInitialSection] =
    useState<AgentEditorSection>("avatar");
  const [createAgentWizardNonce, setCreateAgentWizardNonce] = useState(0);
  const [createAgentWizardOpen, setCreateAgentWizardOpen] = useState(false);
  const [createAgentBusy, setCreateAgentBusy] = useState(false);
  const [createAgentModalError, setCreateAgentModalError] = useState<string | null>(
    null,
  );
  const [companyBuilderOpen, setCompanyBuilderOpen] = useState(false);
  const [companyBuilderNonce, setCompanyBuilderNonce] = useState(0);
  const [companyBuilderBusy, setCompanyBuilderBusy] = useState(false);
  const [companyBuilderError, setCompanyBuilderError] = useState<string | null>(null);
  const [companyBuilderStatusLine, setCompanyBuilderStatusLine] = useState<string | null>(null);
  const [companyBuilderInput, setCompanyBuilderInput] = useState<CompanyBuilderInput>({
    businessDescription: "",
    improvedBrief: "",
  });
  const [lastCompanyPlan, setLastCompanyPlan] = useState<CompanyBuilderPlan | null>(null);
  const [companyCreatedSignal, setCompanyCreatedSignal] = useState(0);
  const [createdCompanyName, setCreatedCompanyName] = useState<string | null>(null);
  const [officeCameraCenterSignal, setOfficeCameraCenterSignal] = useState(0);
  const [createAgentBlock, setCreateAgentBlock] =
    useState<CreateAgentBlockState | null>(null);
  const [deleteAgentBlock, setDeleteAgentBlock] =
    useState<OfficeDeleteMutationBlockState | null>(null);
  const [preparedPhoneCallsByAgentId, setPreparedPhoneCallsByAgentId] = useState<
    Record<string, PreparedPhoneCallEntry>
  >({});
  const [preparedTextMessagesByAgentId, setPreparedTextMessagesByAgentId] = useState<
    Record<string, PreparedTextMessageEntry>
  >({});
  const promptedPhoneCallKeysRef = useRef<Set<string>>(new Set());
  const preparedPhoneCallKeysRef = useRef<Set<string>>(new Set());
  const spokenPhoneCallKeysRef = useRef<Set<string>>(new Set());
  const promptedTextMessageKeysRef = useRef<Set<string>>(new Set());
  const preparedTextMessageKeysRef = useRef<Set<string>>(new Set());
  const [deskAssignmentByDeskUid, setDeskAssignmentByDeskUid] = useState<
    Record<string, string>
  >({});
  const [deskAssignmentsLoadedKey, setDeskAssignmentsLoadedKey] = useState<string | null>(null);
  const activeOrganizationKey = useRef<string | null>(null);
  useLayoutEffect(() => { activeOrganizationKey.current = officeOrganization.key; }, [officeOrganization.key]);
  // The runtime has one Hermes floor regardless of the visible department floor.
  const activeFloorId = DEFAULT_ACTIVE_FLOOR_ID;
  const [gatewayModelCatalog, setGatewayModelCatalog] = useState<{
    agentId: string | null;
    models: GatewayModelChoice[];
  }>({ agentId: null, models: [] });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [stationRequest, setStationRequest] = useState<OfficeStationRequest | null>(null);
  const [stationError, setStationError] = useState<string | null>(null);
  const roomAudio = useOfficeRoomAudio();
  const [marketplaceOpen, setMarketplaceOpen] = useState(false);
  // Office renderer preference (3D immersive vs. 2D pixel). Resolved after
  // mount so SSR markup stays deterministic.
  const [officeRenderMode, setOfficeRenderMode] = useState<OfficeRenderMode | null>(null);
  const request3dRenderMode = useRef<((mode: OfficeRenderMode) => void) | null>(null);
  const [officeLayout, setOfficeLayout] = useState(loadOfficeLayout);
  const [floorSelection, setFloorSelection] = useState<{ gatewayKey: string; id: string } | null>(null);
  const request3dViewSwitch = useRef<((switchView: () => boolean | void) => void) | null>(null);
  const pendingFloorNavigation = useRef(0);
  useLayoutEffect(() => {
    pendingFloorNavigation.current += 1;
  }, [gatewayUrl, officeLayout, officeRenderMode]);
  const changeOfficeLayout = useCallback((layout: OfficeLayout) => {
    saveOfficeLayout(layout);
    setOfficeLayout(layout);
    setFloorSelection(null);
  }, []);
  const layoutPreference = useMemo(() => ({ layout: officeLayout, onChange: changeOfficeLayout }), [officeLayout, changeOfficeLayout]);
  useEffect(() => {
    setOfficeRenderMode(initialEditMode ? "3d" : resolveInitialOfficeRenderMode());
  }, [initialEditMode]);
  const [pixelKanbanOpen, setPixelKanbanOpen] = useState(false);
  const closePixelKanban = useCallback(() => setPixelKanbanOpen(false), []);
  const handleOfficeRenderModeChange = useCallback((mode: OfficeRenderMode) => {
    saveOfficeRenderMode(mode);
    if (mode === "3d") closePixelKanban();
    setOfficeRenderMode(mode);
  }, [closePixelKanban]);
  const openOfficeStation = useCallback((station: OfficeStation) => {
    pendingFloorNavigation.current += 1;
    setFloorSelection(null);
    setStationError(null);
    setStationRequest({ station });
    setSidebarOpen(false);
    if (officeRenderMode !== "3d") handleOfficeRenderModeChange("3d");
  }, [handleOfficeRenderModeChange, officeRenderMode]);
  const settleOfficeStation = useCallback((request: OfficeStationRequest, error: string | null) => {
    setStationRequest((current) => current === request ? null : current);
    if (error) {
      setStationError(error);
      setSidebarOpen(true);
    }
  }, []);
  const [kanbanInstallPromptOpen, setKanbanInstallPromptOpen] = useState(false);
  const [kanbanInstallProgress, setKanbanInstallProgress] = useState<{
    active: boolean;
    percent: number;
    message: string;
    error: string | null;
  }>({
    active: false,
    percent: 0,
    message: "",
    error: null,
  });
  const [danceUntilByAgentId, setDanceUntilByAgentId] = useState<Record<string, number>>({});
  const initJukeboxStore = useJukeboxStore((state) => state.init);
  const jukeboxToken = useJukeboxStore((state) => state.token);
  // Auto-open jukebox panel for legacy direct-auth callbacks.
  const [jukeboxOpen, setJukeboxOpen] = useState(() => {
    if (typeof window === "undefined") return false;
    const searchParams = new URL(window.location.href).searchParams;
    return searchParams.has("code");
  });
  const [activeSidebarTab, setActiveSidebarTab] =
    useState<HQSidebarTab>("inbox");
  const pendingJukeboxCommandTimeoutsRef = useRef<
    Map<string, { requestKey: string; timeoutId: number }>
  >(new Map());
  const handledJukeboxRequestKeyByAgentIdRef = useRef<Record<string, string>>({});
  const router = useRouter();
  const { showOnboarding: showLegacyOnboarding } = useOnboardingState();
  const { preferences: workspacePreferences, loadError: workspaceLoadError, reload: reloadWorkspacePreferences, save: saveWorkspacePreferences } =
    useSharedOfficePreferences();
  const [workspaceSaveError, setWorkspaceSaveError] = useState<string | null>(null);
  const [didDismissOnboarding, setDidDismissOnboarding] = useState(false);
  const [onboardingSaving, setOnboardingSaving] = useState(false);
  const [onboardingSaveError, setOnboardingSaveError] = useState<string | null>(null);
  const onboardingSaveInFlight = useRef(false);
  const legacyOnboardingMigrated = useRef(false);
  const showOnboarding = !didDismissOnboarding &&
    (workspacePreferences?.onboardingCompleted === null || !workspacePreferences
      ? showLegacyOnboarding
      : !workspacePreferences.onboardingCompleted);
  useEffect(() => {
    if (workspacePreferences?.onboardingCompleted !== null || showLegacyOnboarding || legacyOnboardingMigrated.current) return;
    legacyOnboardingMigrated.current = true;
    void saveWorkspacePreferences({ onboardingCompleted: true }).catch((error: unknown) => {
      setWorkspaceSaveError(error instanceof Error ? error.message : t("Could not save onboarding state."));
    });
  }, [saveWorkspacePreferences, showLegacyOnboarding, workspacePreferences]);
  const saveWorkspaceFurniture = useCallback(async (furniture: FurnitureItem[], expectedRevision: number) => {
    const saved = await saveWorkspacePreferences({ furniture }, expectedRevision);
    return saved.furnitureRevision;
  }, [saveWorkspacePreferences]);
  const [forceShowOnboarding, setForceShowOnboarding] = useState(false);
  const activeFloor = getOfficeFloor();
  const visibleLocalDeskAgentIds = useMemo(() => new Set(officeRoster.flatMap((agent) =>
    hiddenProfileIds.has(agent.agentId) ? [] : [agent.agentId])), [hiddenProfileIds, officeRoster]);
  const loadedDeskAssignments = deskAssignmentsLoadedKey && deskAssignmentsLoadedKey === officeOrganization.key
    ? deskAssignmentByDeskUid : null;
  const availableDeskInventory = officeRenderMode === "3d" && loadedDeskAssignments
    ? standardDeskInventory : null;
  const saveDeskAllocation = useCallback(async (placements: DeskPlacement[], organizationRevision: number, releases: Record<string, string> = {}) => {
    const key = officeOrganization.key;
    if (!key || activeOrganizationKey.current !== key || !loadedDeskAssignments || organizationRevision !== officeOrganization.organization.revision ||
      placements.some(({ deskUid, agentId }) => !visibleLocalDeskAgentIds.has(agentId) ||
        !availableDeskInventory?.some((desk) => desk._uid === deskUid))) {
      throw new Error(t("The office changed. Preview the assignments again."));
    }
    const assignments = Object.fromEntries(placements.map(({ deskUid, agentId }) => [deskUid, agentId]));
    await settingsCoordinator.applyPatchNow({ deskAllocations: { [key]: { organizationRevision, assignments, releases } } });
    const settings = await settingsCoordinator.loadSettings();
    if (!settings) throw new Error(t("Studio could not confirm the desk assignments."));
    const saved = resolveDeskAssignments(settings, key);
    const confirmed = Object.entries(assignments).every(([deskUid, agentId]) => saved[deskUid] === agentId) &&
      Object.entries(releases).every(([deskUid, agentId]) => saved[deskUid] !== agentId);
    if (activeOrganizationKey.current !== key) return;
    setDeskAssignmentByDeskUid((previous) => {
      if (previous === deskAssignmentByDeskUid) return saved;
      if (!confirmed) return previous;
      const current = Object.fromEntries(Object.entries(previous).filter(([deskUid, agentId]) => releases[deskUid] !== agentId));
      const occupied = new Set(Object.values(current));
      const additions = Object.entries(assignments).filter(([deskUid, agentId]) =>
        !Object.hasOwn(current, deskUid) && !occupied.has(agentId));
      return { ...current, ...Object.fromEntries(additions) };
    });
    if (!confirmed) throw new Error(t("The organization or an assignment changed. Preview the desks again."));
  }, [availableDeskInventory, deskAssignmentByDeskUid, loadedDeskAssignments, officeOrganization.key, officeOrganization.organization.revision,
    settingsCoordinator, visibleLocalDeskAgentIds]);
  const organizationReady = Boolean(officeOrganization.key && !officeOrganization.loading && !officeOrganization.error);
  const hrOrganization = useHrOrganization({
    scope: organizationReady && !hr.error ? hr.scope : null,
    isCurrent: hr.isCurrent,
    employees: hrEmployees,
    dismissedAgentIds: dismissedHrAgentIds,
    organization: officeOrganization.organization,
    reloadOrganization: officeOrganization.reload,
    saveOrganization: officeOrganization.save,
    desks: availableDeskInventory,
    deskAgentIds: visibleLocalDeskAgentIds,
    assignments: loadedDeskAssignments,
    saveDesks: saveDeskAllocation,
  });

  useEffect(() => {
    initJukeboxStore();
  }, [initJukeboxStore]);
  useEffect(() => {
    const handlePlaybackStarted = () => {
      const now = Date.now();
      const until = now + OFFICE_DANCE_MS;
      setDanceUntilByAgentId(
        createReplaySafeUpdater((previous) => {
          const next: Record<string, number> = {};
          for (const agent of state.agents) {
            next[agent.agentId] = until;
          }
          return { ...previous, ...next };
        }),
      );
    };
    window.addEventListener(
      SOUNDHERMES_PLAYBACK_STARTED_EVENT_NAME,
      handlePlaybackStarted,
    );
    return () => {
      window.removeEventListener(
        SOUNDHERMES_PLAYBACK_STARTED_EVENT_NAME,
        handlePlaybackStarted,
      );
    };
  }, [state.agents]);
  useEffect(() => {
    const now = Date.now();
    // Replay-safe and the same object when nothing expired (see eventTriggers).
    setDanceUntilByAgentId(
      createReplaySafeUpdater((previous) => dropExpiredUntilEntries(previous, now)),
    );
  }, [state.agents]);
  useEffect(() => {
    return () => {
      for (const pendingEntry of pendingJukeboxCommandTimeoutsRef.current.values()) {
        window.clearTimeout(pendingEntry.timeoutId);
      }
      pendingJukeboxCommandTimeoutsRef.current.clear();
    };
  }, []);
  const {
    loaded: officeTitleLoaded,
    title: officeTitle,
    remoteOfficeEnabled,
    remoteOfficeSourceKind,
    remoteOfficeLabel,
    remoteOfficePresenceUrl,
    remoteOfficeGatewayUrl,
    remoteOfficeTokenConfigured,
    setTitle: setOfficeTitle,
    setRemoteOfficeEnabled,
    setRemoteOfficeSourceKind,
    setRemoteOfficeLabel,
    setRemoteOfficePresenceUrl,
    setRemoteOfficeGatewayUrl,
    setRemoteOfficeToken,
  } = useStudioOfficePreference({
    gatewayUrl,
    settingsCoordinator,
  });
  useOfficeFloorRuntimePersistence({
    activeFloorId,
    gatewayUrl,
    status,
    gatewayError,
    settingsCoordinator,
  });
  const {
    error: remoteOfficeError,
    loaded: remoteOfficeLoaded,
    snapshot: remoteOfficeSnapshot,
  } = useRemoteOfficePresence({
    enabled: remoteOfficeEnabled,
    sourceKind: remoteOfficeSourceKind,
    presenceUrl: remoteOfficePresenceUrl,
    gatewayUrl: remoteOfficeGatewayUrl,
  });
  const { snapshot: remoteOfficeLayoutSnapshot } = useRemoteOfficeLayout({
    enabled: remoteOfficeEnabled,
    presenceUrl: remoteOfficePresenceUrl,
  });
  const voice = useStudioVoiceRepliesPreference({ gatewayUrl, settingsCoordinator });
  const {
    enqueue: enqueueVoiceReply,
    preview: previewVoiceReply,
    stop: stopVoiceReplyPlayback,
  } = useVoiceReplyPlayback({
    enabled: voice.loaded && voice.preference.enabled,
    isSpeechAllowed: voice.isSpeechAllowed,
    previewEnabled: voice.loaded && (voice.preference.enabled || voice.preference.boothSpeechEnabled),
    provider: voice.preference.provider,
    voiceId: voice.voiceId,
    speed: voice.preference.speed,
  });
  const audioSettings: OfficeAudioSettingsProps = {
    loaded: voice.loaded,
    preference: voice.preference,
    saveError: voice.error,
    isSpeechAllowed: voice.isSpeechAllowed,
    voiceId: voice.voiceId,
    onChange: voice.patchPreference,
    onVoiceChange: voice.setVoiceId,
    onPreview: previewVoiceReply,
    onStopPlayback: stopVoiceReplyPlayback,
  };
  const showOnboardingWizard = forceShowOnboarding || (showOnboarding && companyCreatedSignal > 0);
  const handleCloseOnboarding = useCallback(() => {
    setOnboardingSaveError(null);
    setCompanyCreatedSignal(0);
    setCreatedCompanyName(null);
    setForceShowOnboarding(false);
  }, []);
  const handleOpenOnboarding = useCallback(() => {
    setOnboardingSaveError(null);
    setCompanyCreatedSignal(0);
    setCreatedCompanyName(null);
    setForceShowOnboarding(true);
  }, []);
  const handleCompleteOnboarding = useCallback(async () => {
    if (onboardingSaveInFlight.current) return;
    onboardingSaveInFlight.current = true;
    setForceShowOnboarding(true);
    setOnboardingSaving(true);
    setOnboardingSaveError(null);
    try {
      const saved = await saveWorkspacePreferences({ onboardingCompleted: true });
      if (saved.onboardingCompleted !== true) throw new Error(t("The shared office did not confirm setup completion."));
      setDidDismissOnboarding(true);
      setWorkspaceSaveError(null);
      handleCloseOnboarding();
      setOfficeCameraCenterSignal((current) => current + 1);
    } catch (error) {
      setOnboardingSaveError(error instanceof Error ? error.message : t("Could not save onboarding state."));
    } finally {
      onboardingSaveInFlight.current = false;
      setOnboardingSaving(false);
    }
  }, [handleCloseOnboarding, saveWorkspacePreferences]);

  const handleAvatarProfileSave = useCallback(
    (agentId: string, profile: AgentAvatarProfile) => {
      dispatch({
        type: "updateAgent",
        agentId,
        patch: { avatarProfile: profile, avatarSeed: profile.seed },
      });
      const key = gatewayUrl.trim();
      if (!key) return;
      settingsCoordinator.schedulePatch(
        { avatars: { [key]: { [agentId]: profile } } },
        0,
      );
    },
    [dispatch, gatewayUrl, settingsCoordinator],
  );
  const focusLocalAgent = useCallback(
    (
      agentId: string,
      options?: { openChat?: boolean; persistFloorId?: FloorId; selectStore?: boolean },
    ) => {
      setSelectedChatAgentId(agentId);
      if (options?.openChat !== false) {
        setChatOpen(true);
      }
      if (options?.selectStore !== false) {
        dispatch({ type: "selectAgent", agentId });
      }
    },
    [dispatch],
  );
  const focusChatTarget = useCallback(
    (agentId: string) => {
      setSelectedChatAgentId(agentId);
      setChatOpen(true);
      if (!isRemoteOfficeAgentId(agentId)) {
        dispatch({ type: "selectAgent", agentId });
      }
    },
    [dispatch],
  );
  const openAgentEditor = useCallback(
    (agentId: string, initialSection: AgentEditorSection = "avatar") => {
      setAgentEditorAgentId(agentId);
      setAgentEditorInitialSection(initialSection);
      focusLocalAgent(agentId, { openChat: false });
    },
    [focusLocalAgent],
  );
  const handleDeskAssignmentChange = useCallback(
    (deskUid: string, agentId: string | null) => {
      const key = gatewayUrl.trim();
      const normalizedDeskUid = deskUid.trim();
      if (!key || !normalizedDeskUid) return;
      setDeskAssignmentByDeskUid((previous) => {
        const next = { ...previous };
        if (agentId) {
          for (const [existingDeskUid, existingAgentId] of Object.entries(
            next,
          )) {
            if (
              existingDeskUid !== normalizedDeskUid &&
              existingAgentId === agentId
            ) {
              delete next[existingDeskUid];
            }
          }
          next[normalizedDeskUid] = agentId;
        } else {
          delete next[normalizedDeskUid];
        }
        return next;
      });
      settingsCoordinator.schedulePatch(
        {
          deskAssignments: {
            [key]: {
              [normalizedDeskUid]: agentId,
            },
          },
        },
        0,
      );
    },
    [gatewayUrl, settingsCoordinator],
  );

  const handleDeskAssignmentsReset = useCallback(
    (deskUids: string[]) => {
      const key = gatewayUrl.trim();
      if (!key || deskUids.length === 0) return;
      setDeskAssignmentByDeskUid((previous) => {
        const next = { ...previous };
        for (const deskUid of deskUids) delete next[deskUid];
        return next;
      });
      settingsCoordinator.schedulePatch(
        {
          deskAssignments: {
            [key]: Object.fromEntries(
              deskUids.map((deskUid) => [deskUid, null]),
            ),
          },
        },
        0,
      );
    },
    [gatewayUrl, settingsCoordinator],
  );

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const hasRunningAgents = useMemo(
    () =>
      state.agents.some(
        (agent) => agent.status === "running" || Boolean(agent.runId),
      ),
    [state.agents],
  );
  const hasDeleteMutationBlock = deleteAgentBlock?.kind === "delete-agent";
  const { enqueueConfigMutation } = useConfigMutationQueue({
    status,
    hasRunningAgents,
    hasRestartBlockInProgress: Boolean(
      deleteAgentBlock && deleteAgentBlock.phase !== "queued",
    ),
  });

  useEffect(() => {
    officeTriggerStateRef.current = officeTriggerState;
  }, [officeTriggerState]);

  useEffect(() => {
    const timerId = window.setInterval(() => {
      setClockTick((value) => value + 1);
    }, 2000);
    return () => {
      window.clearInterval(timerId);
    };
  }, []);

  const loadStudioSettings = useCallback(
    (options?: StudioSettingsLoadOptions) => settingsCoordinator.loadSettings(options),
    [settingsCoordinator],
  );

  useEffect(() => {
    let cancelled = false;
    const key = normalizeGatewayKey(gatewayUrl);
    if (!key) {
      setDeskAssignmentByDeskUid({});
      setDeskAssignmentsLoadedKey(null);
      return;
    }
    void (async () => {
      try {
        const settings = await loadStudioSettings();
        if (cancelled) return;
        setDeskAssignmentByDeskUid(settings ? resolveDeskAssignments(settings, key) : {});
        setDeskAssignmentsLoadedKey(settings ? key : null);
      } catch {
        if (cancelled) return;
        setDeskAssignmentByDeskUid({});
        setDeskAssignmentsLoadedKey(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [gatewayUrl, loadStudioSettings]);

  useEffect(() => {
    let cancelled = false;
    const gatewayKey = gatewayUrl.trim();
    if (!gatewayKey) {
      setCompanyBuilderInput({
        businessDescription: "",
        improvedBrief: "",
      });
      setLastCompanyPlan(null);
      return;
    }
    void (async () => {
      try {
        const settings = await loadStudioSettings({ maxAgeMs: 30_000 });
        if (!settings || cancelled) return;
        const officePreference = resolveOfficePreferencePublic(settings, gatewayKey);
        setCompanyBuilderInput({
          businessDescription: officePreference.companyPrompt,
          improvedBrief: officePreference.companyImprovedBrief,
        });
        if (officePreference.companyPlanJson.trim()) {
          try {
            setLastCompanyPlan(
              JSON.parse(officePreference.companyPlanJson) as CompanyBuilderPlan,
            );
          } catch (error) {
            console.error("Failed to parse saved company plan.", error);
            setLastCompanyPlan(null);
          }
        } else {
          setLastCompanyPlan(null);
        }
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to load company builder preference.", error);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [gatewayUrl, loadStudioSettings]);

  const loadAgents = useCallback(async (options?: {
    forceSettings?: boolean;
    minIntervalMs?: number;
    onlyWhenIdleForMs?: number;
    settingsMaxAgeMs?: number;
    silent?: boolean;
  }) => {
    if (status !== "connected") return;
    if (loadAgentsInFlightRef.current) return loadAgentsInFlightRef.current;
    const now = Date.now();
    const minIntervalMs = options?.minIntervalMs ?? 0;
    if (
      minIntervalMs > 0 &&
      now - lastLoadAgentsStartedAtRef.current < minIntervalMs
    ) {
      return;
    }
    const onlyWhenIdleForMs = options?.onlyWhenIdleForMs ?? 0;
    if (
      onlyWhenIdleForMs > 0 &&
      now - lastGatewayActivityAtRef.current < onlyWhenIdleForMs
    ) {
      return;
    }
    lastLoadAgentsStartedAtRef.current = now;
    const connectionEpochAtStart = connectionEpochRef.current;
    const connectedUrl = client.getConnectedGatewayUrl?.();
    const hello = connectedUrl ? client.getLastHello() : null;
    const isCurrentConnection = () => connectionEpochAtStart === connectionEpochRef.current &&
      (!connectedUrl || (client.getConnectedGatewayUrl() === connectedUrl && client.getLastHello() === hello));
    const task = (async () => {
      if (!options?.silent) {
        setLoading(true);
      }
      try {
        const settingsLoadOptions: StudioSettingsLoadOptions | undefined =
          options?.forceSettings
            ? { force: true }
            : { maxAgeMs: options?.settingsMaxAgeMs ?? 60_000 };
        const commands = await runStudioBootstrapLoadOperation({
          client: provider,
          gatewayUrl,
          cachedConfigSnapshot: gatewayConfigSnapshot.current,
          loadStudioSettings: () => loadStudioSettings(settingsLoadOptions),
          isDisconnectLikeError: isGatewayDisconnectLikeError,
          preferredSelectedAgentId: null,
          hasCurrentSelection: false,
          logError: console.error,
        });
        if (!isCurrentConnection()) {
          return;
        }
        executeStudioBootstrapLoadCommands({
          commands,
          setGatewayConfigSnapshot: (val: GatewayModelPolicySnapshot) => {
            gatewayConfigSnapshot.current = val;
          },
          hydrateAgents,
          dispatchUpdateAgent: (agentId, patch) => {
            dispatch({ type: "updateAgent", agentId, patch });
          },
          setError,
        });
        if (!isCurrentConnection()) {
          return;
        }
        const refreshedAgents = stateRef.current.agents;
        const debugCollector: OfficeDebugRow[] = [];
        const inferredByAgentId = new Map<string, boolean>();
        await Promise.all(
          refreshedAgents.map(async (agent) => {
          if (!isCurrentConnection()) {
            return;
          }
          try {
            const inference = await inferRunningFromAgentSessions({
              client: provider,
              agentId: agent.agentId,
            });
            if (!isCurrentConnection()) {
              return;
            }
            const inferredRunning = inference.inferredRunning;
            inferredByAgentId.set(agent.agentId, inferredRunning);
            if (inference.latestSessionUpdatedAtMs > 0) {
              setLastSeenByAgentId((prev) => ({
                ...prev,
                [agent.agentId]: inference.latestSessionUpdatedAtMs,
              }));
            }
            dispatch({
              type: "inferAgentRunning",
              agentId: agent.agentId,
              sessionKey: agent.sessionKey,
              sessionEpoch: agent.sessionEpoch,
              inferredRunning,
              at: Date.now(),
            });
            if (debugEnabled) {
              debugCollector.push({
                agentId: agent.agentId,
                name: agent.name,
                storeStatus: agent.status,
                runId: agent.runId,
                inferredRunning,
                lastRole: inference.lastRole,
                lastText: inference.lastText,
                messageCount: inference.messageCount,
                detectedSessionKey: inference.sessionKey,
                inspectedSessions: inference.inspectedSessions.join(" | "),
                inferenceSource: inference.inferenceSource,
                at: new Date().toISOString(),
              });
            }
          } catch (error) {
            if (!isGatewayDisconnectLikeError(error)) {
              console.warn(
                "Failed to infer agent run state from history.",
                error,
              );
            }
          }
          }),
        );
        if (!isCurrentConnection()) {
          return;
        }
        if (debugEnabled) {
          setDebugRows(debugCollector);
          console.info("[office-debug] Reconciled agent state.", debugCollector);
        }
        lastGatewayActivityAtRef.current = Date.now();
        setAgentsLoaded(true);
      } finally {
        if (!options?.silent && isCurrentConnection()) {
          setLoading(false);
        }
      }
    })();
    loadAgentsInFlightRef.current = task;
    const clearTask = () => {
      if (loadAgentsInFlightRef.current === task) loadAgentsInFlightRef.current = null;
    };
    void task.then(clearTask, clearTask);
    return task;
  }, [
    client,
    debugEnabled,
    dispatch,
    gatewayUrl,
    hydrateAgents,
    loadStudioSettings,
    provider,
    setError,
    setLoading,
    status,
  ]);

  const lastHrRosterRequest = useRef<{ scope: object; signature: string } | null>(null);
  const { scope: hrScope, isCurrent: isHrCurrent } = hr;
  useEffect(() => {
    if (!hrScope || !hrRosterSignature || (lastHrRosterRequest.current?.scope === hrScope &&
      lastHrRosterRequest.current.signature === hrRosterSignature)) return;
    let active = true;
    const refresh = async () => {
      await loadAgentsInFlightRef.current;
      if (!active || !isHrCurrent()) return;
      lastHrRosterRequest.current = { scope: hrScope, signature: hrRosterSignature };
      await loadAgents({ silent: true });
    };
    void refresh().catch((error: unknown) => {
      if (active && isHrCurrent() && !isGatewayDisconnectLikeError(error)) console.warn(t("Could not refresh the HR roster."), error);
    });
    return () => { active = false; };
  }, [hrRosterSignature, hrScope, isHrCurrent, loadAgents]);

  const handleCloseCreateAgentWizard = useCallback(
    (createdAgentId: string | null) => {
      setCreateAgentWizardOpen(false);
      setCreateAgentModalError(null);
      if (createdAgentId) {
        openAgentEditor(createdAgentId, "IDENTITY.md");
      }
    },
    [openAgentEditor],
  );
  const handleOpenCreateAgentWizard = useCallback(() => {
    setCreateAgentModalError(null);
    setCreateAgentWizardNonce((current) => current + 1);
    setCreateAgentWizardOpen(true);
  }, []);
  const plannerAgent = useMemo(
    () =>
      resolveCompanyPlanningAgent({
        agents: state.agents,
        preferredAgentId: selectedChatAgentId ?? state.selectedAgentId,
      }),
    [selectedChatAgentId, state.agents, state.selectedAgentId],
  );
  const persistCompanyBuilderSnapshot = useCallback(
    (input: CompanyBuilderInput, plan: CompanyBuilderPlan) => {
      const gatewayKey = gatewayUrl.trim();
      if (!gatewayKey) return;
      const snapshot = buildStoredCompanySnapshot({
        prompt: input.businessDescription,
        improvedBrief: input.improvedBrief,
        plan,
      });
      settingsCoordinator.schedulePatch(
        {
          office: {
            [gatewayKey]: {
              companyName: snapshot.companyName,
              companyPrompt: snapshot.prompt,
              companyImprovedBrief: snapshot.improvedBrief,
              companySummary: snapshot.summary,
              companyGeneratedAt: snapshot.generatedAt,
              companyRoleTitles: snapshot.roleTitles,
              companyPlanJson: snapshot.planJson,
            },
          },
        },
        0,
      );
      setCompanyBuilderInput(input);
      setLastCompanyPlan(plan);
    },
    [gatewayUrl, settingsCoordinator],
  );
  const handleOpenCompanyBuilder = useCallback(() => {
    setCompanyBuilderError(null);
    setCompanyBuilderStatusLine(null);
    setCreatedCompanyName(null);
    setCompanyBuilderNonce((current) => current + 1);
    setCompanyBuilderOpen(true);
  }, []);
  const handleCloseCompanyBuilder = useCallback(() => {
    if (companyBuilderBusy) return;
    setCompanyBuilderOpen(false);
    setCompanyBuilderError(null);
    setCompanyBuilderStatusLine(null);
  }, [companyBuilderBusy]);
  const handleClearCompanyBuilder = useCallback(() => {
    const gatewayKey = gatewayUrl.trim();
    setCompanyBuilderInput({
      businessDescription: "",
      improvedBrief: "",
    });
    setLastCompanyPlan(null);
    setCompanyBuilderError(null);
    setCompanyBuilderStatusLine(null);
    if (!gatewayKey) return;
    settingsCoordinator.schedulePatch(
      {
        office: {
          [gatewayKey]: {
            companyName: "",
            companyPrompt: "",
            companyImprovedBrief: "",
            companySummary: "",
            companyGeneratedAt: "",
            companyRoleTitles: [],
            companyPlanJson: "",
          },
        },
      },
      0,
    );
  }, [gatewayUrl, settingsCoordinator]);
  const runCompanyBuilderAiTask = useCallback(
    async (prompt: string, statusText: string) => {
      if (status !== "connected") {
        throw new Error(t("Connect to a runtime before using the company builder."));
      }
      const livePlannerAgent = resolveCompanyPlanningAgent({
        agents: stateRef.current.agents,
        preferredAgentId: selectedChatAgentId ?? state.selectedAgentId,
      });
      if (!livePlannerAgent) {
        throw new Error(t("Create or load at least one agent before using AI suggestions."));
      }
      setCompanyBuilderStatusLine(statusText);
      return runHermesPlanningPrompt({
        client,
        dispatch,
        agent: livePlannerAgent,
        getAgent: (agentId) =>
          stateRef.current.agents.find((entry) => entry.agentId === agentId) ?? null,
        prompt,
      });
    },
    [client, dispatch, selectedChatAgentId, state.selectedAgentId, status],
  );
  const handleImproveCompanyBrief = useCallback(
    async (brief: string) => {
      setCompanyBuilderBusy(true);
      setCompanyBuilderError(null);
      try {
        const improvedBrief = await runCompanyBuilderAiTask(
          buildImproveCompanyBriefPrompt(brief),
          t("Improving your company brief with the connected runtime."),
        );
        setCompanyBuilderInput((current) => ({
          ...current,
          businessDescription: brief,
          improvedBrief,
        }));
        return improvedBrief;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : t("Failed to improve the company brief.");
        setCompanyBuilderError(message);
        throw error;
      } finally {
        setCompanyBuilderBusy(false);
        setCompanyBuilderStatusLine(null);
      }
    },
    [runCompanyBuilderAiTask],
  );
  const handleGenerateCompanyPlan = useCallback(
    async (brief: string) => {
      setCompanyBuilderBusy(true);
      setCompanyBuilderError(null);
      try {
        const response = await runCompanyBuilderAiTask(
          buildGenerateCompanyPlanPrompt(brief),
          t("Generating your AI company structure with the connected runtime."),
        );
        const parsedPlan = parseCompanyPlanFromAssistantText(response);
        const nextInput: CompanyBuilderInput = {
          businessDescription: companyBuilderInput.businessDescription,
          improvedBrief: brief === companyBuilderInput.businessDescription ? "" : brief,
        };
        persistCompanyBuilderSnapshot(nextInput, parsedPlan);
        return parsedPlan;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : t("Failed to generate the company plan.");
        setCompanyBuilderError(message);
        throw error;
      } finally {
        setCompanyBuilderBusy(false);
        setCompanyBuilderStatusLine(null);
      }
    },
    [companyBuilderInput.businessDescription, persistCompanyBuilderSnapshot, runCompanyBuilderAiTask],
  );
  const clearDeletedAgentUiState = useCallback((agentId: string) => {
    setSelectedChatAgentId((current) => (current === agentId ? null : current));
    setAgentEditorAgentId((current) => (current === agentId ? null : current));
    setMonitorAgentId((current) => (current === agentId ? null : current));
    setGithubReviewAgentId((current) => (current === agentId ? null : current));
    setQaTestingAgentId((current) => (current === agentId ? null : current));
    setPreparedPhoneCallsByAgentId((current) => {
      if (!(agentId in current)) return current;
      const next = { ...current };
      delete next[agentId];
      return next;
    });
    setPreparedTextMessagesByAgentId((current) => {
      if (!(agentId in current)) return current;
      const next = { ...current };
      delete next[agentId];
      return next;
    });
  }, []);
  const handleCreateCompanyFromPlan = useCallback(
    async (params: { input: CompanyBuilderInput; plan: CompanyBuilderPlan }) => {
      if (status !== "connected") {
        const message = t("Connect to a runtime before creating the company.");
        setCompanyBuilderError(message);
        throw new Error(message);
      }
      const existingAgentIds = stateRef.current.agents.map((entry) => entry.agentId);
      const hello = client.getLastHello();
      const standalone = hello?.adapterType === "hermes";
      const primaryAgentId = standalone ? resolveAgentsListFromHelloSnapshot(hello.snapshot)?.defaultId : undefined;
      if (standalone && existingAgentIds.length > 0 && !primaryAgentId) {
        const message = t("The standalone gateway did not identify its primary agent.");
        setCompanyBuilderError(message);
        throw new Error(message);
      }
      const shouldSkipWorkspaceCleanupError = (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        return (
          message.includes("Permission denied") ||
          message.includes("HERMES_GATEWAY_SSH_TARGET") ||
          message.includes("Invalid gateway URL") ||
          message.includes("Gateway URL is missing")
        );
      };
      const logDeleteError = (message: string, error: unknown) => {
        if (
          message.startsWith("Failed to move agent workspace/state into trash.") &&
          shouldSkipWorkspaceCleanupError(error)
        ) {
          return;
        }
        console.error(message, error);
      };
      setCompanyBuilderBusy(true);
      setCompanyBuilderError(null);
      try {
        await runCompanyBootstrapOperation({
          input: params.input,
          plan: params.plan,
          existingAgentIds,
          primaryAgentId,
          deleteExistingAgent: async (agentId) => {
            try {
              await deleteAgentViaStudio({
                client,
                agentId,
                logError: logDeleteError,
              });
            } catch (error) {
              if (!shouldSkipWorkspaceCleanupError(error)) {
                throw error;
              }
              await deleteAgentRecordViaStudio({
                client,
                agentId,
                logError: logDeleteError,
              });
            }
          },
          clearReusedAgentState: async (agentId) => {
            if (standalone) return;
            try {
              await trashAgentStateViaStudio({ agentId });
            } catch (error) {
              if (!shouldSkipWorkspaceCleanupError(error)) {
                throw error;
              }
            }
          },
          renameAgent: async (agentId, name) => {
            await renameGatewayAgent({ client, agentId, name });
            dispatch({ type: "updateAgent", agentId, patch: { name } });
          },
          onExistingAgentDeleted: (agentId) => {
            clearDeletedAgentUiState(agentId);
            dispatch({ type: "removeAgent", agentId });
          },
          createAgent: async (name) => createGatewayAgent({ client, name }),
          writeAgentFiles: async (agentId, files) => {
            await writeGatewayAgentFiles({
              client,
              agentId,
              files,
            });
          },
          saveAvatar: (agentId) => {
            handleAvatarProfileSave(
              agentId,
              createDefaultAgentAvatarProfile(randomUUID()),
            );
          },
          loadAgents: () => loadAgents({ forceSettings: true }),
          findAgentById: (agentId) => {
            const liveAgent =
              stateRef.current.agents.find((entry) => entry.agentId === agentId) ?? null;
            if (!liveAgent?.sessionKey) return null;
            return {
              agentId: liveAgent.agentId,
              sessionKey: liveAgent.sessionKey,
            };
          },
          resetAgentSession: async (_agentId, sessionKey) => {
            await client.call("sessions.reset", { key: sessionKey });
          },
          applyPermissions: async (agentId, sessionKey, commandMode) => {
            await applyCreateAgentBootstrapPermissions({
              client,
              agentId,
              sessionKey,
              draft: buildCompanyRolePermissionsDraft(commandMode),
              loadAgents: () => loadAgents({ forceSettings: true }),
            });
          },
          persistSnapshot: persistCompanyBuilderSnapshot,
          setOfficeTitle,
          selectAgent: (agentId) => {
            focusLocalAgent(agentId);
          },
          setStatusLine: setCompanyBuilderStatusLine,
        });
        setCreatedCompanyName(params.plan.companyName);
        setCompanyCreatedSignal((current) => current + 1);
        setCompanyBuilderOpen(false);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : t("Failed to create the company.");
        setCompanyBuilderError(message);
        throw error;
      } finally {
        setCompanyBuilderBusy(false);
      }
    },
    [
      clearDeletedAgentUiState,
      client,
      dispatch,
      handleAvatarProfileSave,
      loadAgents,
      persistCompanyBuilderSnapshot,
      setOfficeTitle,
      status,
    ],
  );
  const createAgentStatusLine = useMemo(() => {
    if (!createAgentBlock) return null;
    if (createAgentBlock.phase === "queued") {
      return t("Waiting for active runs to finish before creating the new agent.");
    }
    return t("Creating {name}.", { name: createAgentBlock.agentName });
  }, [createAgentBlock]);
  const deleteAgentStatusLine = useMemo(() => {
    if (!deleteAgentBlock) return null;
    if (deleteAgentBlock.phase === "queued") {
      return t("Waiting for active runs to finish before deleting {name}.", { name: deleteAgentBlock.agentName });
    }
    return t("Deleting {name}.", { name: deleteAgentBlock.agentName });
  }, [deleteAgentBlock]);
  const pendingNativeProfileRef = useRef<CreatedNativeProfile | null>(null);
  const handleCreateAgentFromIdentity = useCallback(
    async (identity: AgentIdentityValues) => {
      let createdAgentId: string | null = null;
      const success = await runCreateAgentMutationLifecycle(
        {
          payload: {
            name: identity.name,
          },
          status,
          hasCreateBlock: Boolean(createAgentBlock),
          hasRenameBlock: false,
          hasDeleteBlock: Boolean(hasDeleteMutationBlock),
          createAgentBusy,
        },
        {
          enqueueConfigMutation,
          createAgent: async (name) => {
            const files = buildIdentityFileDraft(identity);
            if (client.getLastHello()?.adapterType === "hermes-agent") {
              return writeNativeWizardIdentity({ client, name, content: files["IDENTITY.md"], pending: pendingNativeProfileRef });
            }
            const created = await createGatewayAgent({ client, name });
            await writeGatewayAgentFiles({
              client,
              agentId: created.id,
              files: {
                "IDENTITY.md": files["IDENTITY.md"],
              },
            });
            return { id: created.id };
          },
          setQueuedBlock: ({ agentName, startedAt }) => {
            const queuedCreateBlock = buildQueuedMutationBlock({
              kind: "create-agent",
              agentId: "",
              agentName,
              startedAt,
            });
            setCreateAgentBlock({
              agentName: queuedCreateBlock.agentName,
              phase: "queued",
              startedAt: queuedCreateBlock.startedAt,
            });
          },
          setCreatingBlock: (agentName) => {
            setCreateAgentBlock((current) => {
              if (!current || current.agentName !== agentName) return current;
              return { ...current, phase: "creating" };
            });
          },
          onCompletion: async (completion) => {
            createdAgentId = completion.agentId;
            await loadAgents({ forceSettings: true });
            const createdAgent =
              stateRef.current.agents.find(
                (entry) => entry.agentId === completion.agentId,
              ) ?? null;
            if (createdAgent?.sessionKey && client.getLastHello()?.adapterType !== "hermes-agent") {
              try {
                await applyCreateAgentBootstrapPermissions({
                  client,
                  agentId: createdAgent.agentId,
                  sessionKey: createdAgent.sessionKey,
                  draft: { ...CREATE_AGENT_DEFAULT_PERMISSIONS },
                  loadAgents: () => loadAgents({ forceSettings: true }),
                });
              } catch (error) {
                const message =
                  error instanceof Error
                    ? error.message
                    : t("Failed to apply default permissions.");
                setError(
                  t("Agent created, but default permissions could not be applied: {message}", { message: tError(message) }),
                );
              }
            }
            focusLocalAgent(completion.agentId);
            setCreateAgentBlock(null);
            setCreateAgentModalError(null);
          },
          setCreateAgentModalError,
          setCreateAgentBusy,
          clearCreateBlock: () => {
            setCreateAgentBlock(null);
          },
          onError: setError,
        },
      );
      return success ? createdAgentId : null;
    },
    [
      client,
      createAgentBlock,
      createAgentBusy,
      dispatch,
      enqueueConfigMutation,
      focusLocalAgent,
      hasDeleteMutationBlock,
      loadAgents,
      setError,
      status,
    ],
  );
  const handleFinishCreateAgentAvatar = useCallback(
    async (params: {
      agentId: string;
      draft: PersonalityBuilderDraft;
      profile: AgentAvatarProfile;
    }) => {
      setCreateAgentBusy(true);
      setCreateAgentModalError(null);
      try {
        const files = serializePersonalityFiles(params.draft);
        await writeGatewayAgentFiles({
          client,
          agentId: params.agentId,
          files,
        });
        const currentAgent =
          stateRef.current.agents.find((entry) => entry.agentId === params.agentId) ?? null;
        const nextName = params.draft.identity.name.trim();
        const currentName = currentAgent?.name.trim() ?? "";
        const hello = client.getLastHello();
        const canRename = hello?.adapterType !== "hermes-agent" || hello.features?.methods?.includes("agents.update");
        if (canRename && nextName && nextName !== currentName) {
          const renamed = await renameGatewayAgent({
            client,
            agentId: params.agentId,
            name: nextName,
          });
          if (!renamed) {
            throw new Error(t("Saved the wizard files, but could not rename the live agent."));
          }
        }
        handleAvatarProfileSave(params.agentId, params.profile);
        await loadAgents({ forceSettings: true });
        if (pendingNativeProfileRef.current?.agentId === params.agentId) pendingNativeProfileRef.current = null;
        setCreateAgentWizardOpen(false);
        setCreateAgentModalError(null);
        openAgentEditor(params.agentId, "IDENTITY.md");
      } catch (error) {
        const message =
          error instanceof Error ? error.message : t("Failed to finish creating the agent.");
        setCreateAgentModalError(message);
      } finally {
        setCreateAgentBusy(false);
      }
    },
    [client, handleAvatarProfileSave, loadAgents, openAgentEditor],
  );
  const handleDeleteAgent = useCallback(
    async (agentId: string) => {
      const decision = planAgentSettingsMutation(
        { kind: "delete-agent", agentId },
        {
          status,
          hasCreateBlock: Boolean(createAgentBlock),
          hasRenameBlock: false,
          hasDeleteBlock: Boolean(hasDeleteMutationBlock),
          cronCreateBusy: false,
          cronRunBusyJobId: null,
          cronDeleteBusyJobId: null,
        },
      );
      if (decision.kind === "deny") {
        setError(
          decision.message ?? resolveOfficeMutationGuardMessage(decision.guardReason),
        );
        return;
      }
      const agent = state.agents.find(
        (entry) => entry.agentId === decision.normalizedAgentId,
      );
      if (!agent) return;
      const confirmed = window.confirm(
        t("Delete {name}? This removes the agent record from Hermes and clears its scheduled automations. Hermes3D will not touch workspace files.", { name: agent.name }),
      );
      if (!confirmed) return;

      await runAgentConfigMutationLifecycle({
        kind: "delete-agent",
        label: t("Delete {name}", { name: agent.name }),
        isLocalGateway: false,
        deps: {
          enqueueConfigMutation,
          setQueuedBlock: () => {
            const queuedBlock = buildQueuedMutationBlock({
              kind: "delete-agent",
              agentId: decision.normalizedAgentId,
              agentName: agent.name,
              startedAt: Date.now(),
            });
            setDeleteAgentBlock({
              kind: "delete-agent",
              agentId: queuedBlock.agentId,
              agentName: queuedBlock.agentName,
              phase: queuedBlock.phase,
              startedAt: queuedBlock.startedAt,
              sawDisconnect: queuedBlock.sawDisconnect,
            });
          },
          setMutatingBlock: () => {
            setDeleteAgentBlock((current) => {
              if (!current || current.agentId !== decision.normalizedAgentId) {
                return current;
              }
              return {
                ...current,
                phase: "mutating",
              };
            });
          },
          patchBlockAwaitingRestart: (patch) => {
            setDeleteAgentBlock((current) => {
              if (!current || current.agentId !== decision.normalizedAgentId) {
                return current;
              }
              return {
                ...current,
                ...patch,
              };
            });
          },
          clearBlock: () => {
            setDeleteAgentBlock((current) => {
              if (!current || current.agentId !== decision.normalizedAgentId) {
                return current;
              }
              return null;
            });
          },
          executeMutation: async () => {
            await deleteAgentRecordViaStudio({
              client,
              agentId: decision.normalizedAgentId,
              logError: (message, error) => console.error(message, error),
            });
            clearDeletedAgentUiState(decision.normalizedAgentId);
            dispatch({
              type: "removeAgent",
              agentId: decision.normalizedAgentId,
            });
          },
          shouldAwaitRemoteRestart: async () => false,
          reloadAgents: () => loadAgents({ forceSettings: true }),
          setMobilePaneChat: () => {},
          onError: setError,
        },
      });
    },
    [
      clearDeletedAgentUiState,
      client,
      createAgentBlock,
      dispatch,
      enqueueConfigMutation,
      hasDeleteMutationBlock,
      loadAgents,
      setError,
      state.agents,
      status,
    ],
  );

  useEffect(() => {
    if (!createAgentBlock || createAgentBlock.phase === "queued") return;
    const maxWaitMs = 90_000;
    const elapsed = Date.now() - createAgentBlock.startedAt;
    const remaining = Math.max(0, maxWaitMs - elapsed);
    const timeoutId = window.setTimeout(() => {
      setCreateAgentBlock((current) => {
        if (!current || current.phase === "queued") return current;
        return null;
      });
      setCreateAgentBusy(false);
      setCreateAgentWizardOpen(false);
      setError(t("Agent creation timed out."));
      void loadAgents({ forceSettings: true });
    }, remaining);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [createAgentBlock, loadAgents, setError]);

  const requestAgentHistoryRefresh = useCallback(
    async (params: {
      agentId: string;
      reason: "chat-final-no-trace" | "run-start-no-chat" | "chat-open";
      sessionKey?: string;
    }) => {
      if (status !== "connected") return;
      const requestedSessionKey = params.sessionKey?.trim() ?? "";
      if (requestedSessionKey) {
        try {
          const history = await provider.call<{
            messages?: Record<string, unknown>[];
          }>("chat.history", {
            sessionKey: requestedSessionKey,
            limit: RUNTIME_SYNC_DEFAULT_HISTORY_LIMIT,
          });
          const messages = Array.isArray(history.messages)
            ? history.messages
            : [];
          const derived = buildHistoryLines(messages);
          let lastUser = derived.lastUser?.trim() ?? "";
          if (!lastUser) {
            const previewResult = await provider.call<SummaryPreviewSnapshot>(
              "sessions.preview",
              {
                keys: [requestedSessionKey],
                limit: 12,
                maxChars: 400,
              },
            );
            lastUser =
              resolveLatestUserTextFromPreview(
                previewResult,
                requestedSessionKey,
              ) ?? "";
          }
          const targetAgentId =
            parseAgentIdFromSessionKey(requestedSessionKey) ?? params.agentId;
          const patch: Partial<AgentState> = {};
          if (lastUser) {
            patch.lastUserMessage = lastUser;
          }
          if (derived.lastAssistant) {
            patch.latestPreview = derived.lastAssistant;
          }
          if (typeof derived.lastAssistantAt === "number") {
            patch.lastAssistantMessageAt = derived.lastAssistantAt;
          }
          if (typeof derived.lastUserAt === "number") {
            patch.lastActivityAt = derived.lastUserAt;
          }
          if (Object.keys(patch).length > 0) {
            dispatch({
              type: "updateAgent",
              agentId: targetAgentId,
              patch,
            });
          }
          // Do not replay movement directives from history refresh.
          // History can include old transport commands; replaying them causes auto-walks on load.
          setHermesLogEntries((previous) => {
            const next = [
              ...previous,
              createHermesLogEntry({
                eventName: "history-refresh",
                eventKind: "derived",
                summary: `session=${requestedSessionKey} reason=${params.reason} lastUser=${formatHermesValue(lastUser)} lastAssistant=${formatHermesValue(derived.lastAssistant)}`,
                messageText: lastUser || null,
                streamText: derived.lastAssistant ?? null,
                payload: {
                  sessionKey: requestedSessionKey,
                  reason: params.reason,
                  historyMessageCount: messages.length,
                  lastUser: lastUser || null,
                  lastAssistant: derived.lastAssistant ?? null,
                },
              }),
            ];
            return next.slice(-MAX_HERMES_LOG_ENTRIES);
          });
          if (debugEnabled) {
            console.info(
              "[office-debug] Refreshed transport session history.",
              {
                agentId: targetAgentId,
                requestedSessionKey,
                reason: params.reason,
                lastUser: lastUser || null,
              },
            );
          }
        } catch (error) {
          setHermesLogEntries((previous) => {
            const next = [
              ...previous,
              createHermesLogEntry({
                eventName: "history-refresh",
                eventKind: "error",
                summary: `session=${requestedSessionKey} reason=${params.reason} refresh failed`,
                payload: {
                  sessionKey: requestedSessionKey,
                  reason: params.reason,
                  error: error instanceof Error ? error.message : String(error),
                },
              }),
            ];
            return next.slice(-MAX_HERMES_LOG_ENTRIES);
          });
          if (!isGatewayDisconnectLikeError(error)) {
            console.error(
              "Failed to refresh transport session history.",
              error,
            );
          }
        }
        return;
      }
      const commands = await runHistorySyncOperation({
        client: provider,
        agentId: params.agentId,
        getAgent: (agentId) =>
          stateRef.current.agents.find((entry) => entry.agentId === agentId) ??
          null,
        inFlightSessionKeys: historyInFlightRef.current,
        requestId: randomUUID(),
        loadedAt: Date.now(),
        defaultLimit: RUNTIME_SYNC_DEFAULT_HISTORY_LIMIT,
        maxLimit: RUNTIME_SYNC_MAX_HISTORY_LIMIT,
        transcriptV2Enabled: TRANSCRIPT_V2_ENABLED,
      });
      executeHistorySyncCommands({
        commands,
        dispatch,
        logMetric: (metric, meta) => logTranscriptDebugMetric(metric, meta),
        isDisconnectLikeError: isGatewayDisconnectLikeError,
        logError: (message, error) => console.error(message, error),
      });
      if (debugEnabled) {
        console.info("[office-debug] Requested agent history refresh.", {
          agentId: params.agentId,
          reason: params.reason,
        });
      }
    },
    [debugEnabled, dispatch, provider, status],
  );

  const refreshRecentTransportSessionHistory = useCallback(
    (event: EventFrame) => {
      if (event.event !== "health") return;
      const payload =
        event.payload as
          | {
              agents?: Array<{
                agentId?: unknown;
                sessions?: {
                  recent?: Array<{ key?: unknown; updatedAt?: unknown }>;
                };
              }>;
            }
          | undefined;
      const gatewayAgents = Array.isArray(payload?.agents) ? payload.agents : [];
      if (gatewayAgents.length === 0) return;
      for (const gatewayAgent of gatewayAgents) {
        const agentId =
          typeof gatewayAgent?.agentId === "string"
            ? gatewayAgent.agentId.trim()
            : "";
        if (!agentId) continue;
        const localAgent = stateRef.current.agents.find(
          (agent) => agent.agentId === agentId,
        );
        if (!localAgent?.sessionKey) continue;
        const recentSessions = Array.isArray(gatewayAgent.sessions?.recent)
          ? gatewayAgent.sessions.recent
          : [];
        const latestTransportSession = recentSessions.find((entry) => {
          const sessionKey =
            typeof entry?.key === "string" ? entry.key.trim() : "";
          if (!sessionKey) return false;
          if (isSameSessionKey(sessionKey, localAgent.sessionKey)) return false;
          return parseAgentIdFromSessionKey(sessionKey) === agentId;
        });
        if (!latestTransportSession) continue;
        const sessionKey =
          typeof latestTransportSession.key === "string"
            ? latestTransportSession.key.trim()
            : "";
        if (!sessionKey) continue;
        const updatedAt =
          typeof latestTransportSession.updatedAt === "number" &&
          Number.isFinite(latestTransportSession.updatedAt)
            ? latestTransportSession.updatedAt
            : 0;
        const refreshKey = `${sessionKey}:${updatedAt}`;
        if (lastTransportHistoryRefreshKeyRef.current[agentId] === refreshKey) {
          continue;
        }
        lastTransportHistoryRefreshKeyRef.current[agentId] = refreshKey;
        void requestAgentHistoryRefresh({
          agentId,
          reason: "run-start-no-chat",
          sessionKey,
        });
      }
    },
    [requestAgentHistoryRefresh],
  );

  // Local patch (2026-08-27): the demo-adapter placeholder seed below sets
  // agentsLoaded=true while disconnected, so when the (auto-)connect lands a
  // moment later this effect used to skip hydration and the office stayed
  // stuck on the lone "Main" placeholder. When connected and the fleet is
  // still exactly that placeholder, force one reload per connection.
  const demoPlaceholderReloadRef = useRef(false);
  useEffect(() => {
    if (status !== "connected") {
      demoPlaceholderReloadRef.current = false;
      return;
    }
    const onlyDemoPlaceholder =
      state.agents.length === 1 && state.agents[0]?.agentId === MAIN_AGENT_ID;
    const shouldRecoverFromPlaceholder =
      onlyDemoPlaceholder && !demoPlaceholderReloadRef.current;
    if (agentsLoaded && !shouldRecoverFromPlaceholder) return;
    if (shouldRecoverFromPlaceholder) demoPlaceholderReloadRef.current = true;
    void loadAgents({ forceSettings: true });
  }, [agentsLoaded, loadAgents, state.agents, status]);

  useEffect(() => {
    if (status !== "connected") return;
    if (state.loading) return;
    if (state.agents.length > 0) return;
    const timeoutId = window.setTimeout(() => {
      void loadAgents({ forceSettings: true });
    }, 500);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [loadAgents, state.agents.length, state.loading, status]);

  useEffect(() => {
    if (status === "connected") setConnectionPanelOpen(false);
    if (status === "disconnected") {
      connectionEpochRef.current += 1;
      setCreateAgentWizardOpen(false);
      setCreateAgentBusy(false);
      setCreateAgentModalError(null);
      setCreateAgentBlock(null);
      setDeleteAgentBlock(null);
      loadAgentsInFlightRef.current = null;
      gatewayConfigSnapshot.current = null;
      lastLoadAgentsStartedAtRef.current = 0;
      setLoading(false);
      if (stateRef.current.agents.length === 0) {
        if (selectedAdapterType === "demo") {
          hydrateAgents([createDemoMainAgentSeed()], MAIN_AGENT_ID);
          setAgentsLoaded(true);
        } else {
          setAgentsLoaded(false);
          hydrateAgents([]);
        }
      }
      setFeedEvents([]);
      setDebugRows([]);
      setRunCountByAgentId({});
      setLastSeenByAgentId({});
      prevAssistantPreviewRef.current = {};
      lastGatewayActivityAtRef.current = 0;
    }
  }, [hydrateAgents, selectedAdapterType, setLoading, status]);

  useEffect(() => {
    if (selectedAdapterType !== "demo") return;
    if (status !== "disconnected") return;
    if (state.agents.length > 0) return;
    hydrateAgents([createDemoMainAgentSeed()], MAIN_AGENT_ID);
    setAgentsLoaded(true);
  }, [hydrateAgents, selectedAdapterType, state.agents.length, status]);

  useEffect(() => {
    if (!agentsLoaded) return;
    const previousByAgentId = prevAssistantPreviewRef.current;
    const nextByAgentId: Record<string, { ts: number; text: string }> = {};
    let initialized = Object.keys(previousByAgentId).length > 0;

    for (const agent of state.agents) {
      const previewText = normalizeOfficeFeedText(
        agent.latestPreview ?? agent.lastResult,
      );
      const previewTs = agent.lastAssistantMessageAt ?? 0;
      if (!previewText || previewTs <= 0) continue;
      nextByAgentId[agent.agentId] = { ts: previewTs, text: previewText };
      const previous = previousByAgentId[agent.agentId];
      if (!previous) continue;
      initialized = true;
      if (previous.ts === previewTs && previous.text === previewText) continue;
      if (previewTs < previous.ts) continue;
      setFeedEvents((prev) =>
        [
          {
            id: agent.agentId,
            name: agent.name || "Agent",
            text: previewText,
            ts: previewTs,
            kind: "reply" as const,
          },
          ...prev,
        ].slice(0, 6),
      );
    }

    if (!initialized) {
      prevAssistantPreviewRef.current = nextByAgentId;
      return;
    }
    prevAssistantPreviewRef.current = nextByAgentId;
  }, [agentsLoaded, state.agents]);

  useEffect(() => {
    if (status !== "connected" || !agentsLoaded) return;
    const runtimeHandler = createGatewayRuntimeEventHandler({
      getStatus: () => status,
      getAgents: () => stateRef.current.agents,
      dispatch: (action) => {
        dispatch(action as never);
      },
      queueLivePatch: (agentId, patch) => {
        dispatch({ type: "updateAgent", agentId, patch });
        if ("status" in patch || "runId" in patch) {
          const agent = stateRef.current.agents.find(
            (entry) => entry.agentId === agentId,
          );
          if (agent) {
            const wasWorking = prevWorkingRef.current[agentId] ?? false;
            const isNowWorking =
              patch.status === "running" || Boolean(patch.runId);
            if (isNowWorking !== wasWorking) {
              prevWorkingRef.current[agentId] = isNowWorking;
              const text = isNowWorking ? t("started working") : t("went idle");
              setFeedEvents((prev) =>
                [
                  {
                    id: agentId,
                    name: agent.name || "Agent",
                    text,
                    ts: Date.now(),
                    kind: "status" as const,
                  },
                  ...prev,
                ].slice(0, 6),
              );
              if (isNowWorking) {
                setRunCountByAgentId((prev) => ({
                  ...prev,
                  [agentId]: (prev[agentId] ?? 0) + 1,
                }));
              }
            }
          }
        }
      },
      clearPendingLivePatch: () => {},
      loadSummarySnapshot: async () => {
        await loadAgents({
          minIntervalMs: 3_000,
          settingsMaxAgeMs: 60_000,
          silent: true,
        });
      },
      requestHistoryRefresh: requestAgentHistoryRefresh,
      refreshHeartbeatLatestUpdate: () => {},
      bumpHeartbeatTick: () => {},
      setTimeout: (fn, delayMs) => window.setTimeout(fn, delayMs),
      clearTimeout: (id) => window.clearTimeout(id),
      isDisconnectLikeError: isGatewayDisconnectLikeError,
      logWarn: (message, meta) => console.warn(message, meta),
      updateSpecialLatestUpdate: () => {},
    });

    // Run reconciliation before subscribing to events so dedup keys are
    // populated in the trigger state. This prevents stale gateway event
    // replays from setting timed room holds on page load.
    // Inputs are captured when the update is queued, so a replayed updater is deterministic.
    const reconcileAgents = stateRef.current.agents;
    const reconcileNowMs = Date.now();
    setOfficeTriggerState(
      createReplaySafeUpdater((previous) =>
        reconcileOfficeAnimationTriggerState({
          state: previous,
          agents: reconcileAgents,
          nowMs: reconcileNowMs,
        }),
      ),
    );
    const unsubscribeEvent = client.onEvent((event) => {
      lastGatewayActivityAtRef.current = Date.now();
      setHermesLogEntries((previous) => {
        const next = [...previous, formatHermesEventLogEntry(event)];
        return next.slice(-MAX_HERMES_LOG_ENTRIES);
      });
      refreshRecentTransportSessionHistory(event);
      const eventAgents = stateRef.current.agents;
      const eventNowMs = Date.now();
      setOfficeTriggerState(
        createReplaySafeUpdater((previous) =>
          reduceOfficeAnimationTriggerEvent({
            state: previous,
            event,
            agents: eventAgents,
            nowMs: eventNowMs,
          }),
        ),
      );
      if (debugEnabled) {
        console.info("[office-debug] Gateway event.", {
          event: event.event,
          seq: event.seq,
          payload:
            typeof event.payload === "object" && event.payload !== null
              ? JSON.stringify(event.payload).slice(0, 220)
              : (event.payload ?? null),
        });
      }
      if (
        shouldSuppressPhoneBoothAssistantReply({
          event,
          agents: stateRef.current.agents,
          phoneCallByAgentId: officeTriggerStateRef.current.phoneCallByAgentId,
        })
      ) {
        return;
      }
      if (event.event === "office.speech") {
        // A turn driven from another client (desktop app, TUI, CLI). It has no
        // run of its own, so it bypasses the chat/run machinery and lands
        // straight in the feed, which is what the 3D scene watches for speech.
        const speech = toOfficeSpeechFeedEvent(event.payload, {
          normalizeText: (value) => normalizeOfficeFeedText(value, 240),
        });
        if (speech) {
          setFeedEvents((previous) => [speech, ...previous].slice(0, 6));
        }
        return;
      }
      taskBoardEventHandlerRef.current(event);
      runtimeHandler.handleEvent(event);
    });
    const unsubscribeGap = client.onGap(() => {
      void loadAgents({
        minIntervalMs: 5_000,
        settingsMaxAgeMs: 30_000,
        silent: true,
      });
      void taskBoardRefreshRef.current();
    });

    return () => {
      unsubscribeEvent();
      unsubscribeGap();
      runtimeHandler.dispose();
    };
  }, [
    agentsLoaded,
    client,
    debugEnabled,
    dispatch,
    loadAgents,
    refreshRecentTransportSessionHistory,
    requestAgentHistoryRefresh,
    status,
  ]);

  useEffect(() => {
    if (status !== "connected" || !agentsLoaded) return;
    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadAgents({
        minIntervalMs: 60_000,
        onlyWhenIdleForMs: 120_000,
        settingsMaxAgeMs: 180_000,
        silent: true,
      });
    }, 60_000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [agentsLoaded, loadAgents, status]);

  useEffect(() => {
    if (status !== "connected" || !agentsLoaded) return;
    const handleFocus = () => {
      if (document.visibilityState !== "visible") return;
      void loadAgents({
        minIntervalMs: 15_000,
        settingsMaxAgeMs: 30_000,
        silent: true,
      });
    };
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleFocus);
    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleFocus);
    };
  }, [agentsLoaded, loadAgents, status]);

  useEffect(() => {
    const nowMs = Date.now();
    setOfficeTriggerState(
      createReplaySafeUpdater((previous) =>
        reconcileOfficeAnimationTriggerState({
          state: previous,
          agents: state.agents,
          nowMs,
        }),
      ),
    );
  }, [state.agents]);

  useEffect(() => {
    setMarketplaceGymHoldByAgentId((previous) => {
      const activeAgentIds = new Set(
        state.agents.map((agent) => agent.agentId),
      );
      const next = Object.fromEntries(
        Object.entries(previous).filter(
          ([agentId, held]) => held && activeAgentIds.has(agentId),
        ),
      );
      if (
        Object.keys(previous).length === Object.keys(next).length &&
        Object.keys(previous).every(
          (agentId) => previous[agentId] === next[agentId],
        )
      ) {
        return previous;
      }
      return next;
    });
  }, [state.agents]);

  useEffect(() => {
    if (!monitorAgentId) return;
    if (state.agents.some((agent) => agent.agentId === monitorAgentId)) return;
    setMonitorAgentId(null);
  }, [monitorAgentId, state.agents]);

  useEffect(() => {
    if (!githubReviewAgentId) return;
    if (state.agents.some((agent) => agent.agentId === githubReviewAgentId)) {
      return;
    }
    setGithubReviewAgentId(null);
  }, [githubReviewAgentId, state.agents]);

  useEffect(() => {
    if (!qaTestingAgentId) return;
    if (state.agents.some((agent) => agent.agentId === qaTestingAgentId)) {
      return;
    }
    setQaTestingAgentId(null);
  }, [qaTestingAgentId, state.agents]);

  const modelCatalogAgentId =
    activeAdapterType === "hermes-agent" && selectedChatAgentId && !selectedChatAgentId.startsWith("remote:")
      ? selectedChatAgentId : null;
  useEffect(() => {
    if (status !== "connected" || !runtimeSupportsModels) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await provider.call<{ models: GatewayModelChoice[] }>(
          "models.list",
          modelCatalogAgentId ? { agentId: modelCatalogAgentId } : {},
        );
        if (!cancelled) {
          setGatewayModelCatalog({ agentId: modelCatalogAgentId, models: Array.isArray(result.models) ? result.models : [] });
        }
      } catch {
        if (!cancelled) setGatewayModelCatalog({ agentId: modelCatalogAgentId, models: [] });
      }
    })();
    return () => { cancelled = true; };
  }, [status, provider, runtimeSupportsModels, modelCatalogAgentId]);
  const gatewayModels = gatewayModelCatalog.agentId === modelCatalogAgentId ? gatewayModelCatalog.models : [];

  useEffect(() => {
    if (chatOpen && !selectedChatAgentId && state.agents.length > 0) {
      setSelectedChatAgentId(state.agents[0].agentId);
    }
  }, [chatOpen, selectedChatAgentId, state.agents]);

  const remoteChatAgentIds = useMemo(
    () => (remoteOfficeSnapshot?.agents ?? []).map((agent) => `remote:${agent.agentId}`),
    [remoteOfficeSnapshot],
  );

  const chatController = useChatInteractionController({
    client: provider,
    draftScope: gatewayUrl,
    draftDebounceMs: mobileChat ? 0 : undefined,
    skipSessionSettingsSync: activeAdapterType === "hermes-agent",
    status,
    agents: state.agents,
    dispatch: (action) => dispatch(action as never),
    setError,
    getAgents: () => stateRef.current.agents,
    clearRunTracking: () => {},
    clearHistoryInFlight: () => {},
    clearSpecialUpdateMarker: () => {},
    clearSpecialLatestUpdateInFlight: () => {},
    setInspectSidebarNull: () => {},
    setMobilePaneChat: () => {},
  });
  const { flushPendingDraft: flushChatDraft } = chatController;

  const focusedChatAgent = selectedChatAgentId
    ? (state.agents.find((agent) => agent.agentId === selectedChatAgentId) ??
      null)
    : null;
  const selectedLocalChatAgentId = focusedChatAgent?.agentId ?? null;
  const focusedChatSessionKey = focusedChatAgent?.sessionKey;
  const focusedChatSessionEpoch = focusedChatAgent?.sessionEpoch;
  const focusedChatHistoryLoaded = focusedChatAgent?.historyLoadedAt != null;
  useEffect(() => {
    if (chatOpen && selectedLocalChatAgentId && focusedChatSessionKey && !focusedChatHistoryLoaded) {
      void requestAgentHistoryRefresh({ agentId: selectedLocalChatAgentId, reason: "chat-open" });
    }
  }, [chatOpen, selectedLocalChatAgentId, focusedChatSessionKey, focusedChatSessionEpoch, focusedChatHistoryLoaded, requestAgentHistoryRefresh]);
  const officeApprovals = useOfficeExecApprovals(client, status, runtimeSupportsApprovals, () => stateRef.current.agents);
  const decisionQueue = useMemo(() => [
    ...Object.values(officeApprovals.pending.approvalsByAgentId).flat(),
    ...officeApprovals.pending.unscopedApprovals,
  ].sort((a, b) => a.expiresAtMs - b.expiresAtMs || a.createdAtMs - b.createdAtMs), [officeApprovals.pending]);
  const agentEditorAgent = agentEditorAgentId
    ? (state.agents.find((agent) => agent.agentId === agentEditorAgentId) ?? null)
    : null;
  const mainAgent =
    state.agents.find((agent) => agent.agentId === MAIN_AGENT_ID) ?? null;

  useEffect(() => {
    if (!selectedChatAgentId) return;
    if (state.agents.some((agent) => agent.agentId === selectedChatAgentId)) return;
    if (remoteChatAgentIds.includes(selectedChatAgentId)) return;
    setSelectedChatAgentId(null);
  }, [remoteChatAgentIds, selectedChatAgentId, state.agents]);

  useEffect(() => {
    if (!agentEditorAgentId) return;
    if (state.agents.some((agent) => agent.agentId === agentEditorAgentId)) return;
    setAgentEditorAgentId(null);
  }, [agentEditorAgentId, state.agents]);

  const runLog = useRunLog({
    client,
    status,
    enabled: runtimeSupportsRunLifecycle,
    agents: state.agents,
  });
  const standupAgentSnapshots = useMemo<StandupAgentSnapshot[]>(
    () =>
      state.agents.map((agent) => ({
        agentId: agent.agentId,
        name: agent.name || agent.agentId,
        latestPreview: agent.latestPreview,
        lastUserMessage: agent.lastUserMessage,
      })),
    [state.agents],
  );
  const standupController = useOfficeStandupController({
    gatewayUrl,
    agents: standupAgentSnapshots,
    hiddenProfileIds,
  });
  const activeProject = useOfficeProject(gatewayUrl, settingsCoordinator);
  const taskBoard = useTaskBoardController({
    gatewayUrl,
    settingsCoordinator,
    client,
    status,
    cronEnabled: runtimeSupportsCron,
    nativeKanban: activeAdapterType === "hermes-agent" || selectedAdapterType === "hermes-agent",
    activeProject: activeProject.project,
    projectReady: activeProject.ready,
    agents: state.agents,
    runLog,
    standup: standupController,
  });
  const ingestTaskBoardEvent = taskBoard.ingestGatewayEvent;
  const standupHandoff = standupController.meeting?.phase === "complete" ? (
    <StandupHandoffPanel
      meeting={standupController.meeting}
      gatewayUrl={gatewayUrl}
      client={client}
      status={status}
      onConfirmed={() => void taskBoard.refreshRemoteTasks()}
    />
  ) : null;
  taskBoardEventHandlerRef.current = ingestTaskBoardEvent;
  taskBoardRefreshRef.current = async () => {
    await taskBoard.refreshSharedTasks();
    await taskBoard.refreshRemoteTasks();
  };
  const handleMarketplaceGymStart = useCallback((agentId: string) => {
    setMarketplaceGymHoldByAgentId((previous) => ({
      ...previous,
      [agentId]: true,
    }));
  }, []);
  const handleMarketplaceGymEnd = useCallback((agentId: string) => {
    setMarketplaceGymHoldByAgentId((previous) => {
      if (!previous[agentId]) return previous;
      const next = { ...previous };
      delete next[agentId];
      return next;
    });
  }, []);
  const marketplace = useOfficeSkillsMarketplace({
    client,
    status,
    enabled: runtimeSupportsSkills,
    agents: state.agents,
    preferredAgentId: selectedLocalChatAgentId,
    onSkillActivityStart: handleMarketplaceGymStart,
    onSkillActivityEnd: handleMarketplaceGymEnd,
  });
  const skillTriggers = useOfficeSkillTriggers({
    client,
    status,
    enabled: runtimeSupportsSkills,
    agents: state.agents,
  });
  const animationNowMs = Date.now();
  const officeAnimationState = useMemo(() => {
    const base = buildOfficeAnimationState({
      state: officeTriggerState,
      agents: state.agents,
      marketplaceGymHoldByAgentId,
      nowMs: animationNowMs,
    });
    const skillTriggerHoldMaps = buildOfficeSkillTriggerHoldMaps(
      skillTriggers.movementTargetByAgentId,
    );

    return {
      ...base,
      danceUntilByAgentId: danceUntilByAgentId,
      deskHoldByAgentId: {
        ...base.deskHoldByAgentId,
        ...skillTriggerHoldMaps.deskHoldByAgentId,
      },
      githubHoldByAgentId: {
        ...base.githubHoldByAgentId,
        ...skillTriggerHoldMaps.githubHoldByAgentId,
      },
      gymHoldByAgentId: {
        ...base.gymHoldByAgentId,
        ...skillTriggerHoldMaps.gymHoldByAgentId,
      },
      jukeboxHoldByAgentId: {
        ...base.jukeboxHoldByAgentId,
        ...skillTriggerHoldMaps.jukeboxHoldByAgentId,
      },
      qaHoldByAgentId: {
        ...base.qaHoldByAgentId,
        ...skillTriggerHoldMaps.qaHoldByAgentId,
      },
      skillGymHoldByAgentId: {
        ...base.skillGymHoldByAgentId,
        ...skillTriggerHoldMaps.skillGymHoldByAgentId,
      },
    };
  }, [
    animationNowMs,
    danceUntilByAgentId,
    marketplaceGymHoldByAgentId,
    officeTriggerState,
    skillTriggers.movementTargetByAgentId,
    state.agents,
  ]);
  const {
    deskHoldByAgentId,
    githubHoldByAgentId,
    jukeboxHoldByAgentId,
    manualGymUntilByAgentId,
    pendingStandupRequest,
    phoneBoothHoldByAgentId,
    phoneCallByAgentId,
    qaHoldByAgentId,
    smsBoothHoldByAgentId,
    skillGymHoldByAgentId,
    textMessageByAgentId,
    workingUntilByAgentId,
  } = officeAnimationState;
  const immediateGymHoldByAgentId = useMemo(
    () => ({
      ...marketplaceGymHoldByAgentId,
      ...skillGymHoldByAgentId,
    }),
    [marketplaceGymHoldByAgentId, skillGymHoldByAgentId],
  );

  useEffect(() => {
    const now = Date.now();
    setGymCooldownUntilByAgentId((previous) => {
      const next: Record<string, number> = {};
      for (const agent of state.agents) {
        const agentId = agent.agentId;
        const immediateHeld = Boolean(immediateGymHoldByAgentId[agentId]);
        const wasImmediateHeld =
          prevImmediateGymHoldRef.current[agentId] ?? false;
        const previousUntil = previous[agentId] ?? 0;
        if (immediateHeld) {
          if (previousUntil > now) {
            next[agentId] = previousUntil;
          }
          continue;
        }
        if (wasImmediateHeld) {
          next[agentId] = now + GYM_WORKOUT_LATCH_MS;
          continue;
        }
        if (previousUntil > now) {
          next[agentId] = previousUntil;
        }
      }
      prevImmediateGymHoldRef.current = Object.fromEntries(
        state.agents.map((agent) => [
          agent.agentId,
          Boolean(immediateGymHoldByAgentId[agent.agentId]),
        ]),
      );
      const prevKeys = Object.keys(previous);
      const nextKeys = Object.keys(next);
      if (
        prevKeys.length === nextKeys.length &&
        nextKeys.every((key) => previous[key] === next[key])
      ) {
        return previous;
      }
      return next;
    });
  }, [immediateGymHoldByAgentId, state.agents]);

  const activeGithubReviewAgentId = useMemo(
    () =>
      state.agents.find((agent) => githubHoldByAgentId[agent.agentId])
        ?.agentId ?? null,
    [githubHoldByAgentId, state.agents],
  );
  const activeQaTestingAgentId = useMemo(
    () =>
      state.agents.find((agent) => qaHoldByAgentId[agent.agentId])?.agentId ??
      null,
    [qaHoldByAgentId, state.agents],
  );
  useEffect(() => {
    setGithubReviewAgentId(activeGithubReviewAgentId);
  }, [activeGithubReviewAgentId]);

  useEffect(() => {
    if (!activeGithubReviewAgentId) return;
    focusLocalAgent(activeGithubReviewAgentId);
  }, [activeGithubReviewAgentId, focusLocalAgent]);

  useEffect(() => {
    setQaTestingAgentId(activeQaTestingAgentId);
  }, [activeQaTestingAgentId]);

  useEffect(() => {
    if (!activeQaTestingAgentId) return;
    focusLocalAgent(activeQaTestingAgentId);
  }, [activeQaTestingAgentId, focusLocalAgent]);

  useEffect(() => {
    const activeKeys = new Set(
      Object.values(phoneCallByAgentId).map((request) => request.key),
    );
    promptedPhoneCallKeysRef.current = new Set(
      [...promptedPhoneCallKeysRef.current].filter((key) => activeKeys.has(key)),
    );
    preparedPhoneCallKeysRef.current = new Set(
      [...preparedPhoneCallKeysRef.current].filter((key) => activeKeys.has(key)),
    );
    spokenPhoneCallKeysRef.current = new Set(
      [...spokenPhoneCallKeysRef.current].filter((key) => activeKeys.has(key)),
    );
    setPreparedPhoneCallsByAgentId((previous) => {
      const next = Object.fromEntries(
        Object.entries(previous).filter(([, entry]) => activeKeys.has(entry.requestKey)),
      );
      if (
        Object.keys(previous).length === Object.keys(next).length &&
        Object.keys(previous).every((agentId) => previous[agentId] === next[agentId])
      ) {
        return previous;
      }
      return next;
    });
  }, [phoneCallByAgentId]);

  useEffect(() => {
    const requests = Object.entries(phoneCallByAgentId);
    if (requests.length === 0) return;

    const appendPromptForAgent = (agentId: string, request: OfficePhoneCallRequest) => {
      const agent = state.agents.find((entry) => entry.agentId === agentId);
      if (!agent) return;
      promptedPhoneCallKeysRef.current.add(request.key);
      void fetch("/api/office/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callee: request.callee,
          message: null,
        }),
      })
        .then(async (response) => {
          const body = (await response.json().catch(() => null)) as {
            scenario?: MockPhoneCallScenario;
          } | null;
          const promptText = body?.scenario?.promptText?.trim();
          if (!response.ok || !promptText) {
            promptedPhoneCallKeysRef.current.delete(request.key);
            return;
          }
          focusLocalAgent(agentId);
          dispatch({
            type: "appendOutput",
            agentId,
            line: buildPhoneCallOutputLine(
              body?.scenario && promptText === `What should I say to ${body.scenario.callee}?`
                ? t("What should I say to {name}?", { name: body.scenario.callee })
                : promptText,
            ),
          });
        })
        .catch(() => {
          promptedPhoneCallKeysRef.current.delete(request.key);
        });
    };

    const prepareScenarioForAgent = (agentId: string, request: OfficePhoneCallRequest) => {
      preparedPhoneCallKeysRef.current.add(request.key);
      void fetch("/api/office/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callee: request.callee,
          message: request.message,
        }),
      })
        .then(async (response) => {
          const body = (await response.json().catch(() => null)) as {
            scenario?: MockPhoneCallScenario;
          } | null;
          const scenario = body?.scenario;
          if (!response.ok || !scenario) {
            preparedPhoneCallKeysRef.current.delete(request.key);
            return;
          }
          setPreparedPhoneCallsByAgentId((previous) => ({
            ...previous,
            [agentId]: {
              requestKey: request.key,
              scenario,
            },
          }));
        })
        .catch(() => {
          preparedPhoneCallKeysRef.current.delete(request.key);
        });
    };

    for (const [agentId, request] of requests) {
      if (
        request.phase === "needs_message" &&
        !promptedPhoneCallKeysRef.current.has(request.key)
      ) {
        appendPromptForAgent(agentId, request);
      }
      if (
        request.phase === "ready_to_call" &&
        !preparedPhoneCallKeysRef.current.has(request.key)
      ) {
        prepareScenarioForAgent(agentId, request);
      }
    }
  }, [dispatch, focusLocalAgent, phoneCallByAgentId, state.agents]);

  const activePhoneBoothAgentId = useMemo(
    () =>
      state.agents.find((agent) => {
        if (!phoneBoothHoldByAgentId[agent.agentId]) return false;
        const prepared = preparedPhoneCallsByAgentId[agent.agentId];
        const request = phoneCallByAgentId[agent.agentId];
        return Boolean(prepared && request && prepared.requestKey === request.key);
      })?.agentId ?? null,
    [phoneBoothHoldByAgentId, phoneCallByAgentId, preparedPhoneCallsByAgentId, state.agents],
  );

  const activePhoneCallScenario = useMemo(() => {
    if (!activePhoneBoothAgentId) return null;
    return preparedPhoneCallsByAgentId[activePhoneBoothAgentId]?.scenario ?? null;
  }, [activePhoneBoothAgentId, preparedPhoneCallsByAgentId]);

  const handlePhoneCallSpeak = useCallback(
    ({ agentId, requestKey }: PhoneCallSpeakPayload) => {
      if (spokenPhoneCallKeysRef.current.has(requestKey)) return;
      spokenPhoneCallKeysRef.current.add(requestKey);
      focusLocalAgent(agentId);
    },
    [focusLocalAgent],
  );

  const handlePhoneCallComplete = useCallback(
    (agentId: string) => {
      setPreparedPhoneCallsByAgentId((previous) => {
        const next = { ...previous };
        delete next[agentId];
        return next;
      });
      const request = phoneCallByAgentId[agentId];
      if (request) {
        dispatch({
          type: "appendOutput",
          agentId,
          line: buildPhoneCallOutputLine(t("Call with {name} finished.", { name: request.callee })),
        });
      }
      setOfficeTriggerState(
        createReplaySafeUpdater((previous) =>
          clearOfficeAnimationTriggerHold({
            state: previous,
            hold: "call",
            agentId,
          }),
        ),
      );
    },
    [dispatch, phoneCallByAgentId],
  );

  useEffect(() => {
    const activeKeys = new Set(
      Object.values(textMessageByAgentId).map((request) => request.key),
    );
    promptedTextMessageKeysRef.current = new Set(
      [...promptedTextMessageKeysRef.current].filter((key) => activeKeys.has(key)),
    );
    preparedTextMessageKeysRef.current = new Set(
      [...preparedTextMessageKeysRef.current].filter((key) => activeKeys.has(key)),
    );
    setPreparedTextMessagesByAgentId((previous) => {
      const next = Object.fromEntries(
        Object.entries(previous).filter(([, entry]) => activeKeys.has(entry.requestKey)),
      );
      if (
        Object.keys(previous).length === Object.keys(next).length &&
        Object.keys(previous).every((agentId) => previous[agentId] === next[agentId])
      ) {
        return previous;
      }
      return next;
    });
  }, [textMessageByAgentId]);

  useEffect(() => {
    const requests = Object.entries(textMessageByAgentId);
    if (requests.length === 0) return;

    const appendPromptForAgent = (agentId: string, request: OfficeTextMessageRequest) => {
      const agent = state.agents.find((entry) => entry.agentId === agentId);
      if (!agent) return;
      promptedTextMessageKeysRef.current.add(request.key);
      void fetch("/api/office/text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipient: request.recipient,
          message: null,
        }),
      })
        .then(async (response) => {
          const body = (await response.json().catch(() => null)) as {
            scenario?: MockTextMessageScenario;
          } | null;
          const promptText = body?.scenario?.promptText?.trim();
          if (!response.ok || !promptText) {
            promptedTextMessageKeysRef.current.delete(request.key);
            return;
          }
          focusLocalAgent(agentId);
          dispatch({
            type: "appendOutput",
            agentId,
            line: buildTextMessageOutputLine(
              body?.scenario && promptText === `What should I message ${body.scenario.recipient}?`
                ? t("What should I message {name}?", { name: body.scenario.recipient })
                : promptText,
            ),
          });
        })
        .catch(() => {
          promptedTextMessageKeysRef.current.delete(request.key);
        });
    };

    const prepareScenarioForAgent = (agentId: string, request: OfficeTextMessageRequest) => {
      preparedTextMessageKeysRef.current.add(request.key);
      void fetch("/api/office/text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipient: request.recipient,
          message: request.message,
        }),
      })
        .then(async (response) => {
          const body = (await response.json().catch(() => null)) as {
            scenario?: MockTextMessageScenario;
          } | null;
          const scenario = body?.scenario;
          if (!response.ok || !scenario) {
            preparedTextMessageKeysRef.current.delete(request.key);
            return;
          }
          setPreparedTextMessagesByAgentId((previous) => ({
            ...previous,
            [agentId]: {
              requestKey: request.key,
              scenario,
            },
          }));
        })
        .catch(() => {
          preparedTextMessageKeysRef.current.delete(request.key);
        });
    };

    for (const [agentId, request] of requests) {
      if (
        request.phase === "needs_message" &&
        !promptedTextMessageKeysRef.current.has(request.key)
      ) {
        appendPromptForAgent(agentId, request);
      }
      if (
        request.phase === "ready_to_send" &&
        !preparedTextMessageKeysRef.current.has(request.key)
      ) {
        prepareScenarioForAgent(agentId, request);
      }
    }
  }, [dispatch, focusLocalAgent, state.agents, textMessageByAgentId]);

  const activeSmsBoothAgentId = useMemo(
    () =>
      state.agents.find((agent) => {
        if (!smsBoothHoldByAgentId[agent.agentId]) return false;
        const prepared = preparedTextMessagesByAgentId[agent.agentId];
        const request = textMessageByAgentId[agent.agentId];
        return Boolean(prepared && request && prepared.requestKey === request.key);
      })?.agentId ?? null,
    [preparedTextMessagesByAgentId, smsBoothHoldByAgentId, state.agents, textMessageByAgentId],
  );

  const activeTextMessageScenario = useMemo(() => {
    if (!activeSmsBoothAgentId) return null;
    return preparedTextMessagesByAgentId[activeSmsBoothAgentId]?.scenario ?? null;
  }, [activeSmsBoothAgentId, preparedTextMessagesByAgentId]);

  const handleTextMessageComplete = useCallback(
    (agentId: string) => {
      setPreparedTextMessagesByAgentId((previous) => {
        const next = { ...previous };
        delete next[agentId];
        return next;
      });
      const request = textMessageByAgentId[agentId];
      if (request) {
        dispatch({
          type: "appendOutput",
          agentId,
          line: buildTextMessageOutputLine(t("Message to {name} sent.", { name: request.recipient })),
        });
      }
      setOfficeTriggerState(
        createReplaySafeUpdater((previous) =>
          clearOfficeAnimationTriggerHold({
            state: previous,
            hold: "text",
            agentId,
          }),
        ),
      );
    },
    [dispatch, textMessageByAgentId],
  );

  const gymHoldByAgentId = useMemo(() => {
    const next: Record<string, boolean> = {};
    for (const agent of state.agents) {
      const agentId = agent.agentId;
      if (
        immediateGymHoldByAgentId[agentId] ||
        (manualGymUntilByAgentId[agentId] ?? 0) > animationNowMs ||
        (gymCooldownUntilByAgentId[agentId] ?? 0) > animationNowMs
      ) {
        next[agentId] = true;
      }
    }
    return next;
  }, [
    animationNowMs,
    gymCooldownUntilByAgentId,
    immediateGymHoldByAgentId,
    manualGymUntilByAgentId,
    state.agents,
  ]);

  const handleOpenAgentChat = useCallback(
    (agentId: string) => {
      flushChatDraft(selectedLocalChatAgentId);
      if (mobileChat) setSidebarOpen(false);
      focusChatTarget(agentId);
    },
    [flushChatDraft, focusChatTarget, mobileChat, selectedLocalChatAgentId],
  );
  const closeChat = () => {
    flushChatDraft(selectedLocalChatAgentId);
    setChatOpen(false);
  };
  const remoteChatSessionKey = useCallback(
    (agentId: string) => JSON.stringify([remoteOfficeSourceKind, remoteOfficeGatewayUrl.trim(), agentId]),
    [remoteOfficeGatewayUrl, remoteOfficeSourceKind],
  );
  const updateRemoteChatSession = useCallback(
    (
      agentId: string,
      updater: (session: RemoteChatSessionState) => RemoteChatSessionState,
    ) => {
      const key = remoteChatSessionKey(agentId);
      setRemoteChatByAgentId((previous) => {
        const current = previous[key] ?? EMPTY_REMOTE_CHAT_SESSION;
        return {
          ...previous,
          [key]: updater(current),
        };
      });
    },
    [remoteChatSessionKey],
  );
  const handleRemoteAgentChatSend = useCallback(
    async (agentId: string, message: string) => {
      const trimmed = message.trim();
      if (!trimmed) return;
      if (trimmed.length > MAX_REMOTE_MESSAGE_CHARS) {
        updateRemoteChatSession(agentId, (session) => ({
          ...session,
          sending: false,
          error: `Remote message must be ${MAX_REMOTE_MESSAGE_CHARS} characters or fewer.`,
        }));
        return;
      }
      const remoteAgentId = isRemoteOfficeAgentId(agentId)
        ? agentId.slice("remote:".length)
        : agentId;
      const sentAt = Date.now();
      updateRemoteChatSession(agentId, (session) => ({
        ...session,
        draft: "",
        sending: true,
        handoffing: false,
        error: null,
        messages: [
          ...session.messages,
          {
            id: randomUUID(),
            role: "user",
            text: trimmed,
            timestampMs: sentAt,
          },
        ],
      }));
      try {
        const deliveryMode =
          (remoteChatByAgentId[remoteChatSessionKey(agentId)]?.mode ?? EMPTY_REMOTE_CHAT_SESSION.mode) === "interval"
            ? "interval"
            : "direct";
        const response = await fetch("/api/office/remote-message", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            agentId: remoteAgentId,
            message: trimmed,
            mode: deliveryMode,
          }),
        });
        const payload = (await response.json()) as {
          error?: string;
          assistantText?: string | null;
        };
        if (!response.ok) {
          throw new Error(payload.error || "Failed to deliver the remote office message.");
        }
        const assistantText =
          typeof payload.assistantText === "string" ? payload.assistantText.trim() : "";
        updateRemoteChatSession(agentId, (session) => ({
          ...session,
          sending: false,
          error: null,
          messages: [
            ...session.messages,
            {
              id: randomUUID(),
              role: "system",
              text: "Delivered to the remote agent.",
              timestampMs: Date.now(),
            },
            ...(assistantText
              ? [
                  {
                    id: randomUUID(),
                    role: "assistant" as const,
                    text: assistantText,
                    timestampMs: Date.now(),
                  },
                ]
              : []),
          ],
        }));
      } catch (error) {
        const messageText =
          error instanceof Error
            ? error.message
            : "Failed to deliver the remote office message.";
        updateRemoteChatSession(agentId, (session) => ({
          ...session,
          sending: false,
          error: messageText,
          messages: [
            ...session.messages,
            {
              id: randomUUID(),
              role: "system",
              text: `Delivery failed: ${messageText}`,
              timestampMs: Date.now(),
            },
          ],
        }));
      }
    },
    [remoteChatByAgentId, remoteChatSessionKey, updateRemoteChatSession],
  );

  const handleRemoteAgentHandoff = useCallback(
    async (agentId: string, task: string) => {
      const trimmed = task.trim();
      if (!trimmed) return;
      if (trimmed.length > MAX_REMOTE_MESSAGE_CHARS) {
        updateRemoteChatSession(agentId, (session) => ({
          ...session,
          handoffing: false,
          error: `Remote handoff must be ${MAX_REMOTE_MESSAGE_CHARS} characters or fewer.`,
        }));
        return;
      }
      const remoteAgentId = isRemoteOfficeAgentId(agentId)
        ? agentId.slice("remote:".length)
        : agentId;
      const sessionSnapshot = remoteChatByAgentId[remoteChatSessionKey(agentId)] ?? EMPTY_REMOTE_CHAT_SESSION;
      const sentAt = Date.now();
      updateRemoteChatSession(agentId, (session) => ({
        ...session,
        draft: "",
        sending: false,
        handoffing: true,
        error: null,
        messages: [
          ...session.messages,
          {
            id: randomUUID(),
            role: "system",
            text: `Handoff queued: ${trimmed}`,
            timestampMs: sentAt,
          },
        ],
      }));
      try {
        const historyContext = (
          sessionSnapshot.messages ?? []
        )
          .slice(-6)
          .map((entry) => `${entry.role}: ${entry.text}`)
          .join("\n");
        const response = await fetch("/api/office/remote-handoff", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            agentId: remoteAgentId,
            task: trimmed,
            context: sessionSnapshot.handoffContext.trim() || historyContext || undefined,
            deliverables:
              sessionSnapshot.handoffDeliverables
                .split(",")
                .map((entry) => entry.trim())
                .filter(Boolean).length > 0
                ? sessionSnapshot.handoffDeliverables
                    .split(",")
                    .map((entry) => entry.trim())
                    .filter(Boolean)
                : ["Acknowledge ownership", "Send the next checkpoint or blocking question"],
            acceptanceCriteria:
              sessionSnapshot.handoffAcceptance.trim() ||
              "Respond with an acknowledgement or the next concrete update.",
          }),
        });
        const payload = (await response.json()) as { error?: string };
        if (!response.ok) {
          throw new Error(payload.error || "Failed to deliver the remote handoff.");
        }
        updateRemoteChatSession(agentId, (session) => ({
          ...session,
          handoffing: false,
          error: null,
          messages: [
            ...session.messages,
            {
              id: randomUUID(),
              role: "system",
              text: "Handoff delivered to the remote agent.",
              timestampMs: Date.now(),
            },
          ],
        }));
      } catch (error) {
        const messageText =
          error instanceof Error ? error.message : "Failed to deliver the remote handoff.";
        updateRemoteChatSession(agentId, (session) => ({
          ...session,
          handoffing: false,
          error: messageText,
          messages: [
            ...session.messages,
            {
              id: randomUUID(),
              role: "system",
              text: `Handoff failed: ${messageText}`,
              timestampMs: Date.now(),
            },
          ],
        }));
      }
    },
    [remoteChatByAgentId, remoteChatSessionKey, updateRemoteChatSession],
  );

  const lastStandupTriggerKeyRef = useRef<string | null>(null);
  const triggerStandupMeeting = useCallback(
    async (message: string) => {
      const trimmed = message.trim();
      if (!trimmed) return false;
      if (
        standupController.meeting &&
        standupController.meeting.phase !== "complete"
      ) {
        return false;
      }
      await standupController.startMeeting("manual");
      return true;
    },
    [standupController],
  );

  const handleGithubReviewDismiss = useCallback(() => {
    if (!githubReviewAgentId) return;
    setOfficeTriggerState(
      createReplaySafeUpdater((previous) =>
        clearOfficeAnimationTriggerHold({
          state: previous,
          hold: "github",
          agentId: githubReviewAgentId,
        }),
      ),
    );
  }, [githubReviewAgentId]);

  const handleQaDismiss = useCallback(() => {
    if (!qaTestingAgentId) return;
    setOfficeTriggerState(
      createReplaySafeUpdater((previous) =>
        clearOfficeAnimationTriggerHold({
          state: previous,
          hold: "qa",
          agentId: qaTestingAgentId,
        }),
      ),
    );
  }, [qaTestingAgentId]);

  const handleChatSend = useCallback(
    async (agentId: string, sessionKey: string, message: string) => {
      stopVoiceReplyPlayback();
      const trimmed = message.trim();
      if (!trimmed) return;
      if (isRemoteOfficeAgentId(agentId)) {
        await handleRemoteAgentChatSend(agentId, trimmed);
        return;
      }

      const intentSnapshot = resolveOfficeIntentSnapshot(trimmed);
      setHermesLogEntries((previous) => {
        const next = [
          ...previous,
          createHermesLogEntry({
            eventName: "office-intent",
            eventKind: "derived",
            summary: `agent=${agentId} gym=${intentSnapshot.gym?.source ?? "-"} qa=${intentSnapshot.qa ?? "-"} github=${intentSnapshot.github ?? "-"} desk=${intentSnapshot.desk ?? "-"} text=${intentSnapshot.text?.phase ?? "-"}`,
            payload: {
              agentId,
              message: trimmed,
              normalized: intentSnapshot.normalized,
              intentSnapshot,
            },
          }),
        ];
        return next.slice(-MAX_HERMES_LOG_ENTRIES);
      });
      const pendingPhoneCall = phoneCallByAgentId[agentId] ?? null;
      const pendingTextMessage = textMessageByAgentId[agentId] ?? null;
      const hasImmediateOfficeTrigger = Boolean(
        intentSnapshot.desk ||
          intentSnapshot.github ||
          intentSnapshot.gym ||
          intentSnapshot.qa ||
          intentSnapshot.standup ||
          intentSnapshot.text,
      );
      const isPhoneCallFollowUp =
        pendingPhoneCall?.phase === "needs_message" &&
        !intentSnapshot.call &&
        !intentSnapshot.text &&
        !intentSnapshot.desk &&
        !intentSnapshot.github &&
        !intentSnapshot.gym &&
        !intentSnapshot.qa &&
        !intentSnapshot.standup;
      const isTextMessageFollowUp =
        pendingTextMessage?.phase === "needs_message" &&
        !intentSnapshot.call &&
        !intentSnapshot.text &&
        !intentSnapshot.desk &&
        !intentSnapshot.github &&
        !intentSnapshot.gym &&
        !intentSnapshot.qa &&
        !intentSnapshot.standup;

      if (
        hasImmediateOfficeTrigger &&
        !intentSnapshot.call &&
        !isPhoneCallFollowUp &&
        !isTextMessageFollowUp
      ) {
        const nowMs = Date.now();
        const runId = randomUUID();
        const triggerAgents = stateRef.current.agents;
        setOfficeTriggerState(
          createReplaySafeUpdater((previous) =>
            reduceOfficeAnimationTriggerEvent({
              state: previous,
              agents: triggerAgents,
              nowMs,
              event: {
                type: "event",
                event: "chat",
                payload: {
                  runId,
                  sessionKey,
                  state: "final",
                  message: {
                    role: "user",
                    content: trimmed,
                  },
                },
              },
            }),
          ),
        );
      }

      if (intentSnapshot.call || isPhoneCallFollowUp) {
        const nowMs = Date.now();
        const runId = randomUUID();
        dispatch({
          type: "updateAgent",
          agentId,
          patch: {
            draft: "",
            lastUserMessage: trimmed,
            lastActivityAt: nowMs,
          },
        });
        dispatch({
          type: "appendOutput",
          agentId,
          line: `> ${trimmed}`,
          transcript: {
            source: "local-send",
            runId,
            sessionKey,
            timestampMs: nowMs,
            role: "user",
            kind: "user",
            confirmed: true,
          },
        });
        const triggerAgents = stateRef.current.agents;
        setOfficeTriggerState(
          createReplaySafeUpdater((previous) =>
            reduceOfficeAnimationTriggerEvent({
              state: previous,
              agents: triggerAgents,
              nowMs,
              event: {
                type: "event",
                event: "chat",
                payload: {
                  runId,
                  sessionKey,
                  state: "final",
                  message: {
                    role: "user",
                    content: trimmed,
                  },
                },
              },
            }),
          ),
        );
        return;
      }

      await chatController.handleSend(agentId, sessionKey, trimmed);
    },
    [
      chatController,
      dispatch,
      handleRemoteAgentChatSend,
      phoneCallByAgentId,
      stopVoiceReplyPlayback,
      textMessageByAgentId,
    ],
  );

  useEffect(() => {
    if (!pendingStandupRequest) return;
    if (lastStandupTriggerKeyRef.current === pendingStandupRequest.key) return;
    if (
      standupController.meeting &&
      standupController.meeting.phase !== "complete"
    ) {
      return;
    }
    lastStandupTriggerKeyRef.current = pendingStandupRequest.key;
    void triggerStandupMeeting(pendingStandupRequest.message).catch((error) => {
      console.error("Failed to trigger standup meeting.", error);
    });
  }, [pendingStandupRequest, standupController.meeting, triggerStandupMeeting]);

  const transcribeVoicePayload = useCallback(
    async (payload: VoiceSendPayload) => {
      const file = new File([payload.blob], payload.fileName, {
        type: payload.mimeType,
      });
      const formData = new FormData();
      formData.set("audio", file);
      const response = await fetch("/api/office/voice/transcribe", {
        method: "POST",
        body: formData,
      });
      const result = (await response.json().catch(() => null)) as {
        transcript?: string | null;
        error?: string;
        ignored?: boolean;
      } | null;
      if (!response.ok) {
        throw new Error(
          result?.error?.trim() || t("Failed to transcribe voice input."),
        );
      }
      if (result?.ignored) {
        return null;
      }
      const transcript = result?.transcript?.trim() ?? "";
      if (!transcript) {
        throw new Error(t("The transcription provider returned an empty transcript."));
      }
      return transcript;
    },
    [],
  );

  const sendVoicePayloadToAgent = useCallback(
    async (
      agent: Pick<AgentState, "agentId" | "sessionKey"> | null,
      payload: VoiceSendPayload,
    ) => {
      if (!agent) {
        throw new Error(t("Target agent not found."));
      }
      const transcript = await transcribeVoicePayload(payload);
      if (!transcript) return;
      await handleChatSend(agent.agentId, agent.sessionKey, transcript);
    },
    [handleChatSend, transcribeVoicePayload],
  );

  const handleVoiceSend = useCallback(
    async (payload: VoiceSendPayload) => {
      if (!focusedChatAgent) {
        throw new Error(t("Select an agent before using push-to-talk."));
      }
      await sendVoicePayloadToAgent(focusedChatAgent, payload);
    },
    [focusedChatAgent, sendVoicePayloadToAgent],
  );

  const {
    state: mainVoiceState,
    error: mainVoiceError,
    supported: mainVoiceSupported,
    start: startMainVoiceRecording,
    stop: stopMainVoiceRecording,
    clearError: clearMainVoiceError,
  } = useVoiceRecorder({
    enabled: status === "connected" && Boolean(mainAgent),
    onVoiceSend: async (payload) => {
      if (!mainAgent) {
        throw new Error(t("Main agent not found."));
      }
      await sendVoicePayloadToAgent(mainAgent, payload);
    },
  });

  useFinalizedAssistantReplyListener(state.agents, ({ text }) => {
    enqueueVoiceReply(text);
  });

  useEffect(() => {
    const optionHeldRef = { current: false };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Alt" || event.repeat || optionHeldRef.current || event.getModifierState("AltGraph") ||
        status !== "connected" || !mainAgent || shouldIgnoreOfficeShortcut(event)) return;
      optionHeldRef.current = true;
      event.preventDefault();
      void startMainVoiceRecording();
    };
    const handleKeyUp = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Alt" || !optionHeldRef.current) return;
      optionHeldRef.current = false;
      event.preventDefault();
      stopMainVoiceRecording();
    };
    const handleWindowBlur = () => {
      if (!optionHeldRef.current) return;
      optionHeldRef.current = false;
      stopMainVoiceRecording();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("keyup", handleKeyUp, true);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("keyup", handleKeyUp, true);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [mainAgent, startMainVoiceRecording, status, stopMainVoiceRecording]);

  useEffect(() => {
    if (!mainVoiceError) return;
    const timer = window.setTimeout(() => {
      clearMainVoiceError();
    }, 4000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [clearMainVoiceError, mainVoiceError]);

  const officeAgents = useMemo(() => {
    void clockTick;
    const now = Date.now();
    const nextCache = new Map<
      string,
      {
        agent: AgentState;
        deskHeld: boolean;
        gymHeld: boolean;
        latchedWorking: boolean;
        officeAgent: OfficeAgent;
        phoneBoothHeld: boolean;
        qaHeld: boolean;
        smsBoothHeld: boolean;
      }
    >();
    const nextOfficeAgents = state.agents.map((agent) => {
      const latchedWorking = (workingUntilByAgentId[agent.agentId] ?? 0) > now;
      const deskHeld = Boolean(deskHoldByAgentId[agent.agentId]);
      const gymHeld = Boolean(gymHoldByAgentId[agent.agentId]);
      const phoneBoothHeld = Boolean(phoneBoothHoldByAgentId[agent.agentId]);
      const qaHeld = Boolean(qaHoldByAgentId[agent.agentId]);
      const smsBoothHeld = Boolean(smsBoothHoldByAgentId[agent.agentId]);
      const cached = officeAgentCacheRef.current.get(agent.agentId);
      if (
        cached &&
        cached.agent === agent &&
        cached.latchedWorking === latchedWorking &&
        cached.deskHeld === deskHeld &&
        cached.gymHeld === gymHeld &&
        cached.phoneBoothHeld === phoneBoothHeld &&
        cached.qaHeld === qaHeld &&
        cached.smsBoothHeld === smsBoothHeld
      ) {
        nextCache.set(agent.agentId, cached);
        return cached.officeAgent;
      }
      const effectiveAgent: AgentState =
        latchedWorking && agent.status !== "error"
          ? {
              ...agent,
              status: "running",
              runId: agent.runId ?? `latched-${agent.agentId}`,
            }
          : (deskHeld || gymHeld || qaHeld || phoneBoothHeld || smsBoothHeld) &&
              agent.status !== "error"
            ? {
                ...agent,
                status: "running",
                runId:
                  agent.runId ??
                  (qaHeld
                    ? `qa-hold-${agent.agentId}`
                    : smsBoothHeld
                      ? `text-hold-${agent.agentId}`
                    : phoneBoothHeld
                      ? `call-hold-${agent.agentId}`
                    : gymHeld
                      ? `gym-hold-${agent.agentId}`
                      : `desk-hold-${agent.agentId}`),
              }
            : agent;
      const officeAgent = mapAgentToOffice(effectiveAgent);
      nextCache.set(agent.agentId, {
        agent,
        deskHeld,
        gymHeld,
        latchedWorking,
        officeAgent,
        phoneBoothHeld,
        qaHeld,
        smsBoothHeld,
      });
      return officeAgent;
    });
    officeAgentCacheRef.current = nextCache;
    return nextOfficeAgents;
  }, [
    clockTick,
    deskHoldByAgentId,
    gymHoldByAgentId,
    phoneBoothHoldByAgentId,
    qaHoldByAgentId,
    smsBoothHoldByAgentId,
    state.agents,
    workingUntilByAgentId,
  ]);
  const streamingTextByAgentId = useMemo(() => {
    const map: Record<string, string | null> = {};
    for (const agent of state.agents) {
      if (agent.streamText?.trim()) {
        map[agent.agentId] = agent.streamText.trim();
      }
    }
    return map;
  }, [state.agents]);
  const hermesLiveStateText = useMemo(() => {
    const lines = ["== LIVE HERMES STATE =="];
    if (state.agents.length === 0) {
      lines.push(t("No agents loaded yet."));
      return lines.join("\n");
    }

    for (const agent of state.agents) {
      lines.push("");
      lines.push(`[${agent.agentId}] ${agent.name || "Agent"}`);
      lines.push(
        `status=${agent.status} runId=${agent.runId ?? "-"} session=${agent.sessionKey}`,
      );
      lines.push(
        `lastActivity=${agent.lastActivityAt ? formatHermesTimestamp(agent.lastActivityAt) : "-"} lastAssistant=${agent.lastAssistantMessageAt ? formatHermesTimestamp(agent.lastAssistantMessageAt) : "-"}`,
      );
      lines.push(
        `latestPreview=${formatHermesValue(agent.latestPreview)} lastUser=${formatHermesValue(agent.lastUserMessage)}`,
      );
      if (agent.thinkingTrace?.trim()) {
        lines.push("thinking>");
        lines.push(agent.thinkingTrace.trim());
      }
      if (agent.streamText?.trim()) {
        lines.push("assistant_stream>");
        lines.push(agent.streamText.trim());
      }
      const recentOutput = agent.outputLines
        .slice(-MAX_HERMES_AGENT_OUTPUT_LINES)
        .map((line) => line.trimEnd())
        .filter(Boolean);
      if (recentOutput.length > 0) {
        lines.push("recent_output>");
        lines.push(...recentOutput);
      }
    }

    return lines.join("\n");
  }, [state.agents]);
  const remoteOfficeAgents = useMemo(
    () =>
      (remoteOfficeSnapshot?.agents ?? []).map((agent) =>
        mapRemotePresenceAgentToOffice(agent)
      ),
    [remoteOfficeSnapshot]
  );
  const liveSubagentCounts = useLiveSubagentCounts(client, activeAdapterType === "hermes-agent");
  const chatRosterEntries = useMemo<ChatRosterEntry[]>(
    () => [
      ...officeRoster.map((agent) => ({
        id: agent.agentId,
        name: agent.name || agent.agentId,
        kind: "local" as const,
        isRunning: agent.status === "running",
        liveSubagentCount: liveSubagentCounts.get(agent.sessionKey),
      })),
      ...remoteOfficeAgents.map((agent) => ({
        id: agent.id,
        name: agent.name || agent.id,
        kind: "remote" as const,
        isRunning: agent.status === "working",
      })),
    ],
    [liveSubagentCounts, officeRoster, remoteOfficeAgents],
  );
  const focusedRemoteChatTarget = selectedChatAgentId
    ? (remoteOfficeAgents.find((agent) => agent.id === selectedChatAgentId) ?? null)
    : null;
  const focusedRemoteChatState = focusedRemoteChatTarget
    ? (remoteChatByAgentId[remoteChatSessionKey(focusedRemoteChatTarget.id)] ?? EMPTY_REMOTE_CHAT_SESSION)
    : null;
  const allVisibleAgents = useMemo(
    () => filterOfficeSceneAgents(officeAgents, remoteOfficeAgents, hiddenSceneProfileIds),
    [hiddenSceneProfileIds, officeAgents, remoteOfficeAgents],
  );
  const remoteOfficeVisible =
    remoteOfficeEnabled &&
    (remoteOfficeSourceKind === "presence_endpoint"
      ? remoteOfficePresenceUrl.trim().length > 0
      : remoteOfficeGatewayUrl.trim().length > 0);
  const remoteOfficeStatusText = !remoteOfficeVisible
    ? t("Remote office disabled.")
    : remoteOfficeError
      ? tError(remoteOfficeError)
      : !remoteOfficeLoaded
        ? t("Loading remote office.")
        : remoteOfficeAgents.length > 0
          ? plural(remoteOfficeAgents.length, "{count} agent visible.", "{count} agents visible.")
          : remoteOfficeSourceKind === "hermes_gateway"
            ? t("Connected to remote gateway. No agents visible yet.")
          : remoteOfficeTokenConfigured
            ? t("Connected. No agents visible yet.")
            : t("No agents visible yet.");
  const remoteMessagingAvailable =
    remoteOfficeSourceKind === "hermes_gateway" &&
    remoteOfficeGatewayUrl.trim().length > 0;
  const remoteMessagingDisabledReason = remoteMessagingAvailable
    ? null
    : remoteOfficeSourceKind !== "hermes_gateway"
      ? t("Remote messaging currently works only with the remote gateway source.")
      : remoteOfficeGatewayUrl.trim().length === 0
      ? t("Remote messaging requires a remote gateway URL in office settings.")
      : t("Remote messaging is unavailable until the remote gateway is configured.");
  const normalizedHermesConsoleSearch = hermesConsoleSearch
    .trim()
    .toLowerCase();
  const filteredHermesLogEntries = useMemo(() => {
    if (!normalizedHermesConsoleSearch) return hermesLogEntries;
    return hermesLogEntries.filter((entry) =>
      [
        entry.timestamp,
        entry.eventName,
        entry.eventKind,
        entry.summary,
        entry.role ?? "",
        entry.messageText ?? "",
        entry.thinkingText ?? "",
        entry.streamText ?? "",
        entry.toolText ?? "",
        entry.payloadText,
      ]
        .join("\n")
        .toLowerCase()
        .includes(normalizedHermesConsoleSearch),
    );
  }, [normalizedHermesConsoleSearch, hermesLogEntries]);
  const hermesLiveStateMatchesSearch = useMemo(() => {
    if (!normalizedHermesConsoleSearch) return true;
    return hermesLiveStateText
      .toLowerCase()
      .includes(normalizedHermesConsoleSearch);
  }, [normalizedHermesConsoleSearch, hermesLiveStateText]);
  const hermesConsoleExportJson = useMemo(
    () =>
      safeJsonStringify({
        exportedAt: new Date().toISOString(),
        searchQuery: hermesConsoleSearch,
        visibleEventCount: filteredHermesLogEntries.length,
        totalEventCount: hermesLogEntries.length,
        liveStateMatchesSearch: hermesLiveStateMatchesSearch,
        liveStateText: hermesLiveStateText,
        events: filteredHermesLogEntries,
      }),
    [
      filteredHermesLogEntries,
      hermesConsoleSearch,
      hermesLiveStateMatchesSearch,
      hermesLiveStateText,
      hermesLogEntries.length,
    ],
  );

  const handleClearHermesConsole = useCallback(() => {
    setHermesLogEntries([]);
  }, []);
  const handleCopyHermesConsoleJson = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(hermesConsoleExportJson);
      setHermesConsoleCopyStatus("copied");
      window.setTimeout(() => {
        setHermesConsoleCopyStatus("idle");
      }, 1800);
    } catch (error) {
      console.error("Failed to copy Hermes console JSON.", error);
      setHermesConsoleCopyStatus("error");
      window.setTimeout(() => {
        setHermesConsoleCopyStatus("idle");
      }, 1800);
    }
  }, [hermesConsoleExportJson]);
  const handleDownloadHermesConsoleJson = useCallback(() => {
    const blob = new Blob([hermesConsoleExportJson], {
      type: "application/json;charset=utf-8",
    });
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `hermes-events-${Date.now()}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.URL.revokeObjectURL(url);
  }, [hermesConsoleExportJson]);

  const monitorByAgentId = useMemo(
    () => {
      const nextCache = new Map<
        string,
        { agent: AgentState; monitor: OfficeDeskMonitor }
      >();
      const nextMonitorByAgentId: Record<string, OfficeDeskMonitor> = {};

      for (const agent of state.agents) {
        const cached = deskMonitorCacheRef.current.get(agent.agentId);
        if (cached && cached.agent === agent) {
          nextCache.set(agent.agentId, cached);
          nextMonitorByAgentId[agent.agentId] = cached.monitor;
          continue;
        }

        const monitor = buildOfficeDeskMonitor(agent);
        const entry = { agent, monitor };
        nextCache.set(agent.agentId, entry);
        nextMonitorByAgentId[agent.agentId] = monitor;
      }

      deskMonitorCacheRef.current = nextCache;
      return nextMonitorByAgentId;
    },
    [state.agents],
  );
  const githubSkill = useMemo<SkillStatusEntry | null>(
    () =>
      marketplace.skillsReport?.skills.find((skill) => {
        const normalizedKey = skill.skillKey.trim().toLowerCase();
        const normalizedName = skill.name.trim().toLowerCase();
        return normalizedKey === "github" || normalizedName === "github";
      }) ?? null,
    [marketplace.skillsReport],
  );
  const soundhermesSkill = useMemo<SkillStatusEntry | null>(
    () =>
      marketplace.skillsReport?.skills.find((skill) => {
        const normalizedKey = skill.skillKey.trim().toLowerCase();
        const normalizedName = skill.name.trim().toLowerCase();
        return normalizedKey === "soundhermes" || normalizedName === "soundhermes";
      }) ?? null,
    [marketplace.skillsReport],
  );
  const taskManagerSkill = useMemo<SkillStatusEntry | null>(
    () =>
      marketplace.skillsReport?.skills.find((skill) => {
        const normalizedKey = skill.skillKey.trim().toLowerCase();
        const normalizedName = skill.name.trim().toLowerCase();
        return normalizedKey === "task-manager" || normalizedName === "task-manager";
      }) ?? null,
    [marketplace.skillsReport],
  );
  const taskManagerReady = useMemo(
    () => (taskManagerSkill ? deriveSkillReadinessState(taskManagerSkill) === "ready" : false),
    [taskManagerSkill],
  );
  // Kanban is built into hermes-agent (`hermes kanban` + the dashboard board
  // API the bridge proxies as tasks.list), so the desk must not demand the
  // task-manager skill there — that skill is the legacy backend's task store.
  const kanbanDeskEnabled =
    taskManagerReady || activeAdapterType === "hermes-agent";
  const soundhermesReady = useMemo(
    () => (soundhermesSkill ? deriveSkillReadinessState(soundhermesSkill) === "ready" : false),
    [soundhermesSkill]
  );

  useEffect(() => {
    if (!soundhermesReady || !jukeboxToken) {
      return;
    }

    const pending = pendingJukeboxCommandTimeoutsRef.current;
    const activeAgentIds = new Set<string>();

    for (const agent of state.agents) {
      if (skillTriggers.movementTargetByAgentId[agent.agentId] !== "jukebox") {
        continue;
      }

      const request = getLatestUserRequestForAgent(agent);
      if (!request) {
        continue;
      }

      activeAgentIds.add(agent.agentId);
      const handledKey = handledJukeboxRequestKeyByAgentIdRef.current[agent.agentId];
      if (handledKey === request.requestKey) {
        continue;
      }

      const existing = pending.get(agent.agentId);
      if (existing?.requestKey === request.requestKey) {
        continue;
      }
      if (existing) {
        window.clearTimeout(existing.timeoutId);
        pending.delete(agent.agentId);
      }

      const timeoutId = window.setTimeout(() => {
        void executeBrowserJukeboxCommand(request.text).then((result) => {
          if (result.ok) {
            handledJukeboxRequestKeyByAgentIdRef.current[agent.agentId] = request.requestKey;
            setJukeboxOpen(true);
            dispatch({
              type: "appendOutput",
              agentId: agent.agentId,
              line: result.reply,
              transcript: {
                role: "assistant",
                kind: "assistant",
                source: "legacy",
                sessionKey: agent.sessionKey,
                timestampMs: Date.now(),
                confirmed: true,
              },
            });
            dispatch({
              type: "updateAgent",
              agentId: agent.agentId,
              patch: {
                latestOverride: result.reply,
                latestOverrideKind: null,
                latestPreview: result.reply,
                lastAssistantMessageAt: Date.now(),
              },
            });
          }
          const latest = pendingJukeboxCommandTimeoutsRef.current.get(agent.agentId);
          if (latest?.timeoutId === timeoutId) {
            pendingJukeboxCommandTimeoutsRef.current.delete(agent.agentId);
          }
        });
      }, 1400);

      pending.set(agent.agentId, {
        requestKey: request.requestKey,
        timeoutId,
      });
    }

    for (const [agentId, pendingEntry] of pending.entries()) {
      if (activeAgentIds.has(agentId)) continue;
      window.clearTimeout(pendingEntry.timeoutId);
      pending.delete(agentId);
    }
  }, [
    jukeboxToken,
    skillTriggers.movementTargetByAgentId,
    soundhermesReady,
    state.agents,
  ]);

  // No longer force-close the jukebox panel when skill is disabled;
  // the panel handles the disabled state itself.

  const usesGatewaySocket = activeAdapterType === "hermes" ||
    activeAdapterType === "hermes-agent" || activeAdapterType === "demo";
  const advertisedMethods = usesGatewaySocket ? client.getLastHello()?.features?.methods : undefined;
  const canCreateAgent = status === "connected" &&
    (advertisedMethods?.includes("agents.create") ?? false);
  const canDeleteAgent = status === "connected" &&
    !hr.enabled && (advertisedMethods?.includes("agents.delete") ?? false);
  const canInstallSkills = status === "connected" && runtimeSupportsSkills;
  const sceneAgents = useMemo(() => status === "connected" ? allVisibleAgents :
    allVisibleAgents.map((agent) => isRemoteOfficeAgentId(agent.id) || agent.status === "idle"
      ? agent
      : { ...agent, status: "idle" as const }), [allVisibleAgents, status]);
  const floorGatewayKey = normalizeGatewayKey(gatewayUrl);
  const departmentFloors = useMemo(() => officeLayout === "floors" ? buildDepartmentFloorViews(
    officeOrganization.sceneOrganization,
    sceneAgents,
    deskAssignmentsLoadedKey === floorGatewayKey ? deskAssignmentByDeskUid : {},
  ) : [], [officeLayout, officeOrganization.sceneOrganization, sceneAgents,
    deskAssignmentsLoadedKey, floorGatewayKey, deskAssignmentByDeskUid]);
  const selectedDepartmentFloor = floorSelection?.gatewayKey === floorGatewayKey
    ? departmentFloors.find(({ id }) => id === floorSelection.id)
    : undefined;
  const selectOfficeFloor = (id: string) => {
    if (id === GROUND_FLOOR_ID) {
      pendingFloorNavigation.current += 1;
      setFloorSelection(null);
      return;
    }
    if (!floorGatewayKey || selectedDepartmentFloor?.id === id || !departmentFloors.some((floor) => floor.id === id)) return;
    const navigation = pendingFloorNavigation.current;
    const openFloor = () => {
      if (navigation !== pendingFloorNavigation.current) return false;
      setFloorSelection({ gatewayKey: floorGatewayKey, id });
    };
    const switchView = officeRenderMode === "3d" && !selectedDepartmentFloor ? request3dViewSwitch.current : null;
    if (switchView) switchView(openFloor);
    else openFloor();
  };
  const floorPickerProps = {
    floors: departmentFloors, value: selectedDepartmentFloor?.id ?? GROUND_FLOOR_ID, onChange: selectOfficeFloor,
  };
  const floorMenu = officeLayout === "floors" ? <OfficeFloorMenu {...floorPickerProps} /> : undefined;
  const connectionNotice = !connectPromptReady || status === "connecting"
    ? t("Office preview · connecting to runtime")
    : status === "disconnected"
      ? t("Office preview · runtime offline")
      : null;

  const runningCount = state.agents.filter(
    (agent) =>
      agent.status === "running" ||
      deskHoldByAgentId[agent.agentId] ||
      gymHoldByAgentId[agent.agentId] ||
      jukeboxHoldByAgentId[agent.agentId] ||
      phoneBoothHoldByAgentId[agent.agentId] ||
      smsBoothHoldByAgentId[agent.agentId] ||
      qaHoldByAgentId[agent.agentId],
  ).length;
  const unseenInboxCount = state.agents.filter(
    (agent) => agent.hasUnseenActivity,
  ).length;
  const showEmptyFleetBanner =
    status === "connected" && agentsLoaded && state.agents.length === 0;
  const hrManager = hrEmployees?.find(({ agentId }) => agentId === HR_MANAGER_ID);
  const hrManagerPresent = Boolean(hrManager?.status === "active" && officeRoster.some(({ agentId }) => agentId === HR_MANAGER_ID));
  const hrManagerDeskIndex = availableDeskInventory?.findIndex(({ _uid }) => loadedDeskAssignments?.[_uid] === HR_MANAGER_ID) ?? -1;
  const emptyFleetMessage =
    state.error?.trim() ||
    t("Connected to the gateway, but no agents were loaded into the office.");

  const hermesConsole = showHermesConsole ? (
    <details className="mx-3 mb-3 rounded border border-cyan-500/25 bg-black/55 text-cyan-100">
      <summary className="cursor-pointer rounded px-3 py-2 text-xs font-medium">
        {t("Agent Event Console")}
      </summary>
      <div className="border-t border-cyan-500/15 px-3 py-2 font-mono text-[10px] leading-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="mr-auto text-cyan-100/55">
            {t("agents")} {state.agents.length} {t("| events")}{" "}
            {filteredHermesLogEntries.length}/{hermesLogEntries.length}
          </span>
          <button
            type="button"
            onClick={() => {
              void handleCopyHermesConsoleJson();
            }}
            className="rounded border border-cyan-500/20 px-2 py-0.5 text-[9px] text-cyan-100/70 transition-colors hover:border-cyan-400/45 hover:text-cyan-50"
          >
            {hermesConsoleCopyStatus === "copied"
              ? t("Copied")
              : hermesConsoleCopyStatus === "error"
                ? t("Copy Failed")
                : t("Copy JSON")}
          </button>
          <button
            type="button"
            onClick={handleDownloadHermesConsoleJson}
            className="rounded border border-cyan-500/20 px-2 py-0.5 text-[9px] text-cyan-100/70 transition-colors hover:border-cyan-400/45 hover:text-cyan-50"
          >
            {t("Download JSON")}
          </button>
          <button
            type="button"
            onClick={handleClearHermesConsole}
            className="rounded border border-cyan-500/20 px-2 py-0.5 text-[9px] text-cyan-100/70 transition-colors hover:border-cyan-400/45 hover:text-cyan-50"
          >
            {t("Clear")}
          </button>
        </div>
        <div className="flex flex-col gap-3">
          <div className="rounded border border-cyan-500/10 bg-cyan-950/10 p-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={hermesConsoleSearch}
                onChange={(event) =>
                  setHermesConsoleSearch(event.target.value)
                }
                placeholder={t("Search logs, payloads, thinking, user text.")}
                className="min-w-0 flex-1 rounded border border-cyan-500/20 bg-black/35 px-2 py-1 text-[10px] normal-case tracking-normal text-cyan-50 placeholder:text-cyan-100/30 focus:border-cyan-400/40 focus:outline-none"
              />
              {hermesConsoleSearch ? (
                <button
                  type="button"
                  onClick={() => setHermesConsoleSearch("")}
                  className="rounded border border-cyan-500/20 px-2 py-1 text-[9px] uppercase tracking-[0.16em] text-cyan-100/70 transition-colors hover:border-cyan-400/45 hover:text-cyan-50"
                >
                  {t("Reset")}
                </button>
              ) : null}
            </div>
          </div>
          {hermesLiveStateMatchesSearch ? (
            <div className="rounded border border-cyan-500/10 bg-cyan-950/10 p-2">
              <div className="mb-1 text-[9px] uppercase tracking-[0.16em] text-cyan-300/70">
                {t("Live Hermes State")}
              </div>
              <pre className="whitespace-pre-wrap break-words text-cyan-100/80">
                {renderHermesHighlightedText(
                  hermesLiveStateText,
                  hermesConsoleSearch,
                )}
              </pre>
            </div>
          ) : (
            <div className="rounded border border-cyan-500/10 bg-cyan-950/10 p-2 text-cyan-100/45">
              {t("Live Hermes state does not match the current search.")}
            </div>
          )}
          <div className="text-[9px] uppercase tracking-[0.16em] text-cyan-300/70">
            {t("Raw Hermes Gateway Events")}
          </div>
          {filteredHermesLogEntries.length === 0 ? (
            <div className="rounded border border-cyan-500/10 bg-cyan-950/10 p-2 text-cyan-100/45">
              {hermesLogEntries.length === 0
                ? t("No Hermes gateway events received yet.")
                : t("No Hermes events match the current search.")}
            </div>
          ) : (
            filteredHermesLogEntries.map((entry) => {
              const isUserMessage = entry.role === "user";
              return (
                <div
                  key={entry.id}
                  className={`rounded border p-2 ${
                    isUserMessage
                      ? "border-amber-400/30 bg-amber-950/12"
                      : "border-cyan-500/12 bg-cyan-950/8"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div
                      className={`text-[9px] uppercase tracking-[0.16em] ${
                        isUserMessage
                          ? "text-amber-300/85"
                          : "text-cyan-300/75"
                      }`}
                    >
                      {renderHermesHighlightedText(
                        `[${entry.timestamp}] ${entry.eventName} / ${entry.eventKind}`,
                        hermesConsoleSearch,
                      )}
                    </div>
                    {entry.role ? (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[9px] uppercase ${
                          isUserMessage
                            ? "bg-amber-400/15 text-amber-200"
                            : "bg-cyan-400/10 text-cyan-200/80"
                        }`}
                      >
                        {entry.role}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 whitespace-pre-wrap break-words text-cyan-100/55">
                    {renderHermesHighlightedText(
                      entry.summary,
                      hermesConsoleSearch,
                    )}
                  </div>
                  {entry.messageText ? (
                    <div className="mt-2 rounded border border-amber-400/20 bg-amber-950/25 px-2 py-1 text-amber-100">
                      <div className="text-[9px] uppercase tracking-[0.16em] text-amber-300/75">
                        {t("User / Message Text")}
                      </div>
                      <div className="mt-1 whitespace-pre-wrap break-words">
                        {renderHermesHighlightedText(
                          entry.messageText,
                          hermesConsoleSearch,
                        )}
                      </div>
                    </div>
                  ) : null}
                  {entry.thinkingText ? (
                    <div className="mt-2 rounded border border-fuchsia-400/15 bg-fuchsia-950/15 px-2 py-1 text-fuchsia-100/90">
                      <div className="text-[9px] uppercase tracking-[0.16em] text-fuchsia-300/70">
                        {t("Thinking")}
                      </div>
                      <div className="mt-1 whitespace-pre-wrap break-words">
                        {renderHermesHighlightedText(
                          entry.thinkingText,
                          hermesConsoleSearch,
                        )}
                      </div>
                    </div>
                  ) : null}
                  {entry.streamText ? (
                    <div className="mt-2 rounded border border-cyan-400/15 bg-cyan-950/18 px-2 py-1 text-cyan-50/90">
                      <div className="text-[9px] uppercase tracking-[0.16em] text-cyan-300/70">
                        {t("Stream")}
                      </div>
                      <div className="mt-1 whitespace-pre-wrap break-words">
                        {renderHermesHighlightedText(
                          entry.streamText,
                          hermesConsoleSearch,
                        )}
                      </div>
                    </div>
                  ) : null}
                  {entry.toolText ? (
                    <div className="mt-2 rounded border border-violet-400/15 bg-violet-950/15 px-2 py-1 text-violet-100/90">
                      <div className="text-[9px] uppercase tracking-[0.16em] text-violet-300/70">
                        {t("Tool Output")}
                      </div>
                      <div className="mt-1 whitespace-pre-wrap break-words">
                        {renderHermesHighlightedText(
                          entry.toolText,
                          hermesConsoleSearch,
                        )}
                      </div>
                    </div>
                  ) : null}
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[9px] uppercase tracking-[0.16em] text-cyan-300/55">
                      {t("Raw Payload")}
                    </summary>
                    <pre className="mt-1 whitespace-pre-wrap break-words text-cyan-100/45">
                      {renderHermesHighlightedText(
                        entry.payloadText,
                        hermesConsoleSearch,
                      )}
                    </pre>
                  </details>
                </div>
              );
            })
          )}
        </div>
      </div>
    </details>
  ) : null;

  return (
    <main className="relative h-full w-full overflow-hidden bg-black">
      {workspaceLoadError || workspaceSaveError ? (
        <div role="alert" className="absolute bottom-24 left-3 right-10 z-[34] rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground sm:right-auto">
          {tError(workspaceLoadError ?? workspaceSaveError ?? "")}
          {workspaceLoadError ? (
            <button type="button" className="ui-btn-secondary ml-2 px-2 py-1" onClick={() => void reloadWorkspacePreferences()}>
              {t("Retry loading office settings")}
            </button>
          ) : null}
        </div>
      ) : null}
      {connectionNotice || showOnboarding ? (
        <div className="pointer-events-none absolute bottom-14 left-3 right-9 z-[35] flex flex-wrap items-center gap-2 sm:right-auto">
          {connectionNotice ? (
            <span role="status" className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground">
              {connectionNotice}
            </span>
          ) : null}
          {connectionNotice ? (
            <button
              type="button"
              aria-expanded={connectionPanelOpen}
              aria-controls="office-connection-panel"
              onClick={() => setConnectionPanelOpen((open) => !open)}
              className="ui-btn-secondary pointer-events-auto min-h-9 px-2.5 text-xs"
            >
              {t("Runtime connection")}
            </button>
          ) : null}
          {showOnboarding ? (
            <button
              type="button"
              onClick={() => {
                setConnectionPanelOpen(false);
                handleOpenOnboarding();
              }}
              className="ui-btn-secondary pointer-events-auto min-h-9 px-2.5 text-xs"
            >
              {t("Set up office")}
            </button>
          ) : null}
        </div>
      ) : null}
      {connectionPanelOpen && status !== "connected" ? (
        <section
          id="office-connection-panel"
          aria-label={t("Runtime connection")}
          className="absolute inset-x-3 bottom-28 z-40 flex max-h-[min(65dvh,700px)] flex-col rounded-xl border border-border bg-background shadow-2xl sm:right-auto sm:w-[min(92vw,660px)]"
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-3 py-2">
            <h2 className="text-sm font-semibold text-foreground">{t("Runtime connection")}</h2>
            <button type="button" className="ui-btn-secondary min-h-9 px-2.5 text-xs" onClick={() => setConnectionPanelOpen(false)}>
              {t("Close connection setup")}
            </button>
          </div>
          <div className="min-h-0 overflow-y-auto p-3">
            <GatewayConnectScreen
              renderMode={officeRenderMode ?? undefined}
              onRenderModeChange={(mode) => {
                const request = request3dRenderMode.current ?? handleOfficeRenderModeChange;
                request(mode);
              }}
              gatewayUrl={gatewayUrl}
              token={token}
              selectedAdapterType={selectedAdapterType}
              activeAdapterType={activeAdapterType}
              localGatewayDefaults={localGatewayDefaults}
              status={status}
              error={gatewayError}
              onGatewayUrlChange={setGatewayUrl}
              onTokenChange={setToken}
              onAdapterTypeChange={setSelectedAdapterType}
              onUseLocalDefaults={useLocalGatewayDefaults}
              onConnect={() => void connect()}
            />
          </div>
        </section>
      ) : null}
      <section className="relative h-full min-h-0 min-w-0 overflow-hidden"
        data-office-view-floor={officeLayout === "floors" ? selectedDepartmentFloor?.id ?? GROUND_FLOOR_ID : undefined}>
        {officeRenderMode === null ? (
        <div
          className="flex h-full w-full items-center justify-center bg-[radial-gradient(ellipse_at_center,#1c1208_0%,#0d0804_70%)]"
          aria-hidden
        >
          <p className="select-none font-mono text-xs tracking-[0.4em] text-amber-100/25">
            HERMES3D
          </p>
        </div>
        ) : officeRenderMode === "2d" ? (
        <PixelOffice2D
          key={selectedDepartmentFloor?.id ?? GROUND_FLOOR_ID}
          agents={selectedDepartmentFloor?.agents ?? sceneAgents}
          organization={officeOrganization.sceneOrganization}
          layoutPreference={layoutPreference}
          departmentFloor={selectedDepartmentFloor}
          floorMenu={floorMenu}
          deskAssignmentByDeskUid={deskAssignmentByDeskUid}
          animationState={selectedDepartmentFloor ? null : officeAnimationState}
          streamingTextByAgentId={streamingTextByAgentId}
          renderMode={officeRenderMode}
          onRenderModeChange={handleOfficeRenderModeChange}
          onAgentChatSelect={(agentId) => {
            handleOpenAgentChat(agentId);
          }}
          onAddAgent={canCreateAgent ? handleOpenCreateAgentWizard : undefined}
          onAgentEdit={status === "connected" ? (agentId) => openAgentEditor(agentId, "avatar") : undefined}
          onAgentDelete={canDeleteAgent ? (agentId) => void handleDeleteAgent(agentId) : undefined}
          onJukeboxInteract={!selectedDepartmentFloor && status === "connected" ? () => setJukeboxOpen(true) : undefined}
          onKanbanInteract={selectedDepartmentFloor ? undefined : () => {
            if (kanbanDeskEnabled || !canInstallSkills) setPixelKanbanOpen(true);
            else setKanbanInstallPromptOpen(true);
          }}
          officeTitle={officeTitle}
          officeTitleLoaded={officeTitleLoaded}
          onOfficeTitleChange={setOfficeTitle}
          gatewayStatus={status}
          gatewayUrl={gatewayUrl}
          gatewayToken={token}
          selectedAdapterType={selectedAdapterType}
          activeAdapterType={activeAdapterType}
          onGatewayDisconnect={disconnect}
          onGatewayConnect={() => void connect()}
          onGatewayUrlChange={setGatewayUrl}
          onGatewayTokenChange={setToken}
          onGatewayAdapterTypeChange={setSelectedAdapterType}
          onOpenOnboarding={handleOpenOnboarding}
          remoteOfficeEnabled={remoteOfficeEnabled}
          remoteOfficeSourceKind={remoteOfficeSourceKind}
          remoteOfficeLabel={remoteOfficeLabel}
          remoteOfficePresenceUrl={remoteOfficePresenceUrl}
          remoteOfficeGatewayUrl={remoteOfficeGatewayUrl}
          remoteOfficeTokenConfigured={remoteOfficeTokenConfigured}
          onRemoteOfficeEnabledChange={setRemoteOfficeEnabled}
          onRemoteOfficeSourceKindChange={setRemoteOfficeSourceKind}
          onRemoteOfficeLabelChange={setRemoteOfficeLabel}
          onRemoteOfficePresenceUrlChange={setRemoteOfficePresenceUrl}
          onRemoteOfficeGatewayUrlChange={setRemoteOfficeGatewayUrl}
          onRemoteOfficeTokenChange={setRemoteOfficeToken}
          audioSettings={audioSettings}
        />
        ) : selectedDepartmentFloor ? (
        <DepartmentFloor3D
          key={selectedDepartmentFloor.id}
          view={selectedDepartmentFloor}
          floorMenu={floorMenu}
          onChat={handleOpenAgentChat}
          onSwitchToPixel={() => handleOfficeRenderModeChange("2d")}
        />
        ) : (
        <RetroOffice3D
          agents={sceneAgents}
          layoutPreference={layoutPreference}
          floorMenu={floorMenu}
          initialEditMode={initialEditMode}
          organization={officeOrganization.sceneOrganization}
          storageNamespace={activeFloor.id}
          layoutPreset="office"
          sharedFurniture={workspacePreferences?.furniture}
          sharedFurnitureRevision={workspacePreferences?.furnitureRevision}
          sharedFurnitureLoadFailed={Boolean(workspaceLoadError)}
          onSaveSharedFurniture={saveWorkspaceFurniture}
          officeCenterSignal={officeCameraCenterSignal}
          animationState={officeAnimationState}
          deskAssignmentByDeskUid={deskAssignmentByDeskUid}
          githubReviewAgentId={githubReviewAgentId}
          qaTestingAgentId={qaTestingAgentId}
          phoneBoothAgentId={activePhoneBoothAgentId}
          phoneCallScenario={activePhoneCallScenario}
          smsBoothAgentId={activeSmsBoothAgentId}
          textMessageScenario={activeTextMessageScenario}
          monitorAgentId={monitorAgentId}
          monitorByAgentId={monitorByAgentId}
          loadKanbanRunMonitor={
            (activeAdapterType === "hermes-agent" || selectedAdapterType === "hermes-agent") &&
            monitorAgentId && !isRemoteOfficeAgentId(monitorAgentId)
              ? (monitorHello?.features?.methods?.includes("tasks.runMonitor") ? loadKanbanRunMonitor : null)
              : undefined
          }
          githubSkill={githubSkill}
          activeProject={activeProject.project}
          projectReady={activeProject.ready}
          taskManagerEnabled={kanbanDeskEnabled}
          stationRequest={stationRequest}
          onStationRequestResult={settleOfficeStation}
          roomAudioPreference={roomAudio.preference}
          soundhermesEnabled={soundhermesReady}
          officeTitle={officeTitle}
          officeTitleLoaded={officeTitleLoaded}
          remoteOfficeEnabled={remoteOfficeEnabled}
          remoteOfficeSourceKind={remoteOfficeSourceKind}
          remoteOfficeLabel={remoteOfficeLabel}
          remoteOfficePresenceUrl={remoteOfficePresenceUrl}
          remoteOfficeGatewayUrl={remoteOfficeGatewayUrl}
          remoteOfficeStatusText={remoteOfficeStatusText}
          remoteLayoutSnapshot={remoteOfficeLayoutSnapshot}
          remoteOfficeTokenConfigured={remoteOfficeTokenConfigured}
          audioSettings={audioSettings}
          onOfficeTitleChange={setOfficeTitle}
          onRemoteOfficeEnabledChange={setRemoteOfficeEnabled}
          onRemoteOfficeSourceKindChange={setRemoteOfficeSourceKind}
          onRemoteOfficeLabelChange={setRemoteOfficeLabel}
          onRemoteOfficePresenceUrlChange={setRemoteOfficePresenceUrl}
          onRemoteOfficeGatewayUrlChange={setRemoteOfficeGatewayUrl}
          onRemoteOfficeTokenChange={setRemoteOfficeToken}
          atmAnalytics={{
            client,
            status,
            agents: state.agents,
            gatewayUrl,
            settingsCoordinator,
          }}
          gatewayUrl={gatewayUrl}
          gatewayToken={token}
          selectedAdapterType={selectedAdapterType}
          activeAdapterType={activeAdapterType}
          onGatewayDisconnect={disconnect}
          onGatewayConnect={() => void connect()}
          onGatewayUrlChange={setGatewayUrl}
          onGatewayTokenChange={setToken}
          onGatewayAdapterTypeChange={setSelectedAdapterType}
          onOpenOnboarding={handleOpenOnboarding}
          renderMode={officeRenderMode}
          onRenderModeChange={handleOfficeRenderModeChange}
          renderModeRequestRef={request3dRenderMode}
          viewSwitchRequestRef={officeLayout === "floors" ? request3dViewSwitch : undefined}
          feedEvents={feedEvents}
          gatewayStatus={status}
          runCountByAgentId={runCountByAgentId}
          lastSeenByAgentId={lastSeenByAgentId}
          streamingTextByAgentId={streamingTextByAgentId}
          standupMeeting={standupController.meeting}
          standupHandoff={standupHandoff}
          standupAutoOpenBoard={standupController.openBoardByDefault}
          onStandupArrivalsChange={(arrivedAgentIds) => {
            void standupController.reportArrivals(arrivedAgentIds);
          }}
          onStandupStartRequested={() => {
            if (
              !standupController.meeting ||
              standupController.meeting.phase === "complete"
            ) {
              void standupController.startMeeting("manual");
            }
          }}
          onMonitorSelect={(agentId) => {
            setMonitorAgentId(agentId);
            if (agentId && !isRemoteOfficeAgentId(agentId)) {
              focusLocalAgent(agentId, { openChat: false });
            }
          }}
          onAgentChatSelect={(agentId) => {
            handleOpenAgentChat(agentId);
          }}
          onAddAgent={canCreateAgent ? handleOpenCreateAgentWizard : undefined}
          onAgentEdit={status === "connected" ? (agentId) => openAgentEditor(agentId, "avatar") : undefined}
          onAgentDelete={canDeleteAgent ? (agentId) => void handleDeleteAgent(agentId) : undefined}
          onDeskAssignmentChange={handleDeskAssignmentChange}
          onDeskAssignmentsReset={handleDeskAssignmentsReset}
          onStandardDeskInventoryChange={setStandardDeskInventory}
          onGithubReviewDismiss={() => {
            handleGithubReviewDismiss();
          }}
          onQaLabDismiss={() => {
            handleQaDismiss();
          }}
          onPhoneCallSpeak={handlePhoneCallSpeak}
          onPhoneCallComplete={handlePhoneCallComplete}
          onTextMessageComplete={handleTextMessageComplete}
          onOpenGithubSkillSetup={() => {
            setMarketplaceOpen(true);
          }}
          onJukeboxInteract={status === "connected" ? () => setJukeboxOpen(true) : undefined}
          onKanbanInteract={() => {
            if (canInstallSkills) setKanbanInstallPromptOpen(true);
            else {
              setActiveSidebarTab("kanban");
              setSidebarOpen(true);
            }
          }}
          taskBoardAgents={state.agents}
          taskBoardCardsByStatus={taskBoard.cardsByStatus}
          taskBoardSelectedCard={taskBoard.selectedCard}
          taskBoardActiveRuns={taskBoard.activeRuns}
          taskBoardCronJobs={taskBoard.cronJobs}
          taskBoardCronLoading={taskBoard.cronLoading}
          taskBoardCronError={
            taskBoard.sharedTasksError ?? taskBoard.gatewayTasksError ?? taskBoard.cronError
          }
          taskBoardCaptureDebug={showHermesConsole ? taskBoard.taskCaptureDebug : undefined}
          taskBoardWriteCapabilities={taskBoard.writeCapabilities}
          onTaskBoardCreateCard={() => {
            taskBoard.createManualCard();
          }}
          onTaskBoardMoveCard={taskBoard.moveCard}
          onTaskBoardSelectCard={(cardId) => {
            taskBoard.selectCard(cardId);
          }}
          onTaskBoardUpdateCard={taskBoard.updateCard}
          onTaskBoardDeleteCard={taskBoard.removeCard}
          onTaskBoardRefreshCronJobs={() => {
            void taskBoard.refreshSharedTasks();
            void taskBoard.refreshRemoteTasks();
            void taskBoard.refreshCronJobs();
          }}
        />
        )}
        {officeRenderMode && officeLayout === "floors" ? (
          <OfficeFloorPicker {...floorPickerProps} />
        ) : null}
        {jukeboxOpen ? (
          soundhermesReady ? (
            <JukeboxPanel
              client={client}
              onClose={() => setJukeboxOpen(false)}
              selectedAgentName={focusedChatAgent?.name ?? null}
            />
          ) : (
            <JukeboxDisabledPanel
              onClose={() => setJukeboxOpen(false)}
              onInstall={() => {
                setJukeboxOpen(false);
                setMarketplaceOpen(true);
              }}
            />
          )
        ) : null}
        {kanbanInstallPromptOpen && canInstallSkills ? (
          <KanbanDisabledPanel
            onClose={() => {
              if (kanbanInstallProgress.active) {
                return;
              }
              setKanbanInstallPromptOpen(false);
              setKanbanInstallProgress({
                active: false,
                percent: 0,
                message: "",
                error: null,
              });
            }}
            onInstall={() => {
              const targetAgentId =
                (selectedChatAgentId ?? state.selectedAgentId ?? state.agents[0]?.agentId ?? "")
                  .trim() || null;
              setKanbanInstallProgress({
                active: true,
                percent: 8,
                message: t("Starting task-manager installation."),
                error: null,
              });
              void (async () => {
                try {
                  await marketplace.handleInstallPackagedSkillAndEnable({
                    skillKey: "task-manager",
                    agentId: targetAgentId,
                    onProgress: ({ percent, message }) => {
                      setKanbanInstallProgress({
                        active: true,
                        percent,
                        message,
                        error: null,
                      });
                    },
                  });
                  setKanbanInstallProgress({
                    active: true,
                    percent: 100,
                    message: t("Refreshing task-manager state in Hermes3D."),
                    error: null,
                  });
                  setKanbanInstallPromptOpen(false);
                  setKanbanInstallProgress({
                    active: false,
                    percent: 0,
                    message: "",
                    error: null,
                  });
                } catch (error) {
                  setKanbanInstallProgress((current) => ({
                    ...current,
                    active: false,
                    error:
                      error instanceof Error
                        ? error.message
                        : t("Failed to install task-manager."),
                  }));
                }
              })();
            }}
            installing={kanbanInstallProgress.active}
            progressPercent={kanbanInstallProgress.percent}
            progressMessage={kanbanInstallProgress.message}
            errorMessage={kanbanInstallProgress.error}
          />
        ) : null}
        {officeRenderMode === "2d" && pixelKanbanOpen ? (
          <KanbanImmersiveScreen
            agents={state.agents}
            project={activeProject.project}
            cardsByStatus={taskBoard.cardsByStatus}
            selectedCard={taskBoard.selectedCard}
            loadNativeTaskDetail={taskBoard.loadNativeTaskDetail}
            activeRuns={taskBoard.activeRuns}
            cronJobs={taskBoard.cronJobs}
            cronLoading={taskBoard.cronLoading}
            cronError={
              taskBoard.sharedTasksError ?? taskBoard.gatewayTasksError ?? taskBoard.cronError
            }
            taskCaptureDebug={showHermesConsole ? taskBoard.taskCaptureDebug : undefined}
            onCreateCard={() => void taskBoard.createManualCard()}
            writeCapabilities={taskBoard.writeCapabilities}
            onMoveCard={taskBoard.moveCard}
            onSelectCard={taskBoard.selectCard}
            onUpdateCard={taskBoard.updateCard}
            onDeleteCard={taskBoard.removeCard}
            onRefreshCronJobs={() => {
              void taskBoard.refreshSharedTasks();
              void taskBoard.refreshRemoteTasks();
              void taskBoard.refreshCronJobs();
            }}
            onClose={closePixelKanban}
          />
        ) : null}
      </section>

      {showEmptyFleetBanner ? (
        <div className="pointer-events-none fixed left-1/2 top-16 z-40 w-full max-w-xl -translate-x-1/2 px-4">
          <div className="pointer-events-auto rounded-lg border border-amber-400/35 bg-black/80 px-4 py-3 shadow-2xl backdrop-blur">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-amber-200/80">
                  {t("Office fleet status")}
                </p>
                <p className="mt-1 text-sm text-amber-50">{tError(emptyFleetMessage)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  className="ui-btn-secondary px-3 py-2 text-xs font-semibold tracking-[0.05em] text-foreground"
                  disabled={!canCreateAgent}
                  onClick={handleOpenCreateAgentWizard}
                >
                  {t("Add Agent")}
                </button>
                <button
                  type="button"
                  className="ui-btn-secondary px-3 py-2 text-xs font-semibold tracking-[0.05em] text-foreground"
                  disabled={!canCreateAgent}
                  onClick={handleOpenCompanyBuilder}
                >
                  {t("Build Company")}
                </button>
                <button
                  type="button"
                  className="ui-btn-secondary px-3 py-2 text-xs font-semibold tracking-[0.05em] text-foreground"
                  onClick={() => {
                    void loadAgents({ forceSettings: true });
                  }}
                >
                  {t("Retry")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {deleteAgentStatusLine ? (
        <div className="pointer-events-none fixed left-1/2 top-5 z-40 -translate-x-1/2 px-4">
          <div className="pointer-events-auto rounded-lg border border-red-400/30 bg-black/85 px-4 py-3 shadow-2xl backdrop-blur">
            <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-red-200/75">
              {t("Fleet mutation")}
            </div>
            <div className="mt-1 text-sm text-red-50">{deleteAgentStatusLine}</div>
          </div>
        </div>
      ) : null}

      {!debugEnabled && !mobileChatOpen ? (
        <HQSidebar
          open={sidebarOpen}
          activeTab={activeSidebarTab}
          inboxCount={unseenInboxCount}
          operationsPanels={{
            stations: {
              label: t("Stations"),
              content: (
                <StationsPanel
                  onOpen={openOfficeStation}
                  is3d={officeRenderMode === "3d"}
                  error={stationError}
                  audio={roomAudio.preference}
                  onAudioChange={roomAudio.update}
                />
              ),
            },
            ...(officeOrganization.key ? { knowledge: {
              label: t("Knowledge"),
              content: <KnowledgePanel key={officeOrganization.key} gatewayUrl={officeOrganization.key} />,
            } } : {}),
            organization: {
              label: t("Organization"),
              content: organizationReady ? (
                <OrganizationPanel
                  key={officeOrganization.key ?? undefined}
                  organization={officeOrganization.organization}
                  agents={officeRoster}
                  deskAgentIds={visibleLocalDeskAgentIds}
                  desks={availableDeskInventory}
                  deskAssignments={deskAssignmentByDeskUid}
                  onSaveOrganization={officeOrganization.save}
                  onSaveDeskAssignments={saveDeskAllocation}
                />
              ) : (
                <div className="space-y-2 p-4 text-sm text-slate-300">
                  <p>{officeOrganization.error ? tError(officeOrganization.error) : (officeOrganization.loading ? t("Loading organization…") : t("Connect to a gateway to view its organization."))}</p>
                  {officeOrganization.error && <button type="button" className="ui-btn-secondary px-2 py-1"
                    onClick={officeOrganization.reload}>{t("Retry")}</button>}
                </div>
              ),
            },
            ...(hr.enabled ? { hr: {
              label: t("HR Office"),
              content: (
                <HrOffice manager={hrManager} managerDesk={hrManagerDeskIndex < 0 ? undefined : hrManagerDeskIndex + 1}
                  onOpenManager={hrManagerPresent ? () => handleOpenAgentChat(HR_MANAGER_ID) : undefined}
                  onOpenOrganization={() => setActiveSidebarTab("organization")}
                  organization={hrOrganization}>
                  <HrPanel hr={hr} organization={organizationReady ? officeOrganization.organization : undefined}
                    onOpenLeadChat={handleOpenAgentChat} />
                </HrOffice>
              ),
            } } : {}),
            team: {
              label: t("Team runs"),
              content: (
                <>
                  {officeOrganization.key && officeOrganization.organization.departments.length > 0 && (
                    <label className="grid gap-1 px-3 pt-3 text-xs text-slate-300">
                      {t("Department for team runs")}
                      <select className="rounded border border-white/15 bg-[#0b1119] px-2 py-1.5 text-sm text-slate-100"
                        value={departmentId} onChange={(event) => {
                          const key = officeOrganization.key;
                          if (key) setTeamDepartment({ key, id: event.target.value });
                        }}>
                        <option value="">{t("All departments")}</option>
                        {officeOrganization.organization.departments.map((department) =>
                          <option key={department.id} value={department.id}>{department.name}</option>)}
                      </select>
                    </label>
                  )}
                  <TeamRunPanel key={gatewayUrl} client={client} status={status} agents={officeRoster} eligibleAgentIds={departmentTeamIds} />
                </>
              ),
            },
            projects: {
              label: t("Projects"),
              content: (
                <ProjectsPanel
                  key={`${activeProject.key}:${activeProject.ready}`}
                  preference={activeProject}
                  tasks={taskBoard.visibleCards}
                  tasksLoading={taskBoard.loading || taskBoard.sharedTasksLoading}
                  tasksError={taskBoard.sharedTasksError}
                  onOpenTask={(cardId) => {
                    taskBoard.selectCard(cardId);
                    setActiveSidebarTab("kanban");
                  }}
                />
              ),
            },
            decisions: {
              label: t("Decisions"),
              count: decisionQueue.length,
              content: (
                <DecisionsPanel
                  key={gatewayUrl}
                  approvals={decisionQueue}
                  agents={state.agents}
                  status={status}
                  approvalsSupported={runtimeSupportsApprovals}
                  hiddenProfileIds={hiddenProfileIds}
                  onResolve={officeApprovals.resolve}
                  onProfileVisibilityChange={setProfileVisible}
                />
              ),
            },
            health: {
              label: t("Health"),
              content: (
                <>
                  <ProfileHealthPanel
                    client={client}
                    status={status}
                    gatewayUrl={gatewayUrl}
                    gatewayFileReads={advertisedMethods?.includes("agents.files.get") ?? false}
                    agents={state.agents}
                  />
                  {hermesConsole}
                </>
              ),
            },
          }}
          onToggle={() => setSidebarOpen((prev) => !prev)}
          onTabChange={setActiveSidebarTab}
          onOpenMarketplace={() => setMarketplaceOpen(true)}
          onAddAgent={canCreateAgent ? handleOpenCreateAgentWizard : undefined}
          onOpenCompanyBuilder={canCreateAgent ? handleOpenCompanyBuilder : undefined}
          inboxPanel={
            <InboxPanel
              agents={state.agents}
              onSelectAgent={(agentId) => {
                handleOpenAgentChat(agentId);
                setActiveSidebarTab("inbox");
              }}
            />
          }
          historyPanel={
            <HistoryPanel
              runs={runLog}
              agents={state.agents}
              onSelectAgent={(agentId) => {
                handleOpenAgentChat(agentId);
                setActiveSidebarTab("history");
              }}
            />
          }
          kanbanPanel={
            <TaskBoardPanel
              agents={state.agents}
              project={activeProject.project}
              cardsByStatus={taskBoard.cardsByStatus}
              selectedCard={taskBoard.selectedCard}
              loadNativeTaskDetail={taskBoard.loadNativeTaskDetail}
              activeRuns={taskBoard.activeRuns}
              cronJobs={taskBoard.cronJobs}
              cronLoading={taskBoard.cronLoading}
              cronError={
                taskBoard.sharedTasksError ?? taskBoard.gatewayTasksError ?? taskBoard.cronError
              }
              taskCaptureDebug={showHermesConsole ? taskBoard.taskCaptureDebug : undefined}
              writeCapabilities={taskBoard.writeCapabilities}
              onCreateCard={() => {
                void taskBoard.createManualCard();
                setActiveSidebarTab("kanban");
              }}
              onMoveCard={taskBoard.moveCard}
              onSelectCard={taskBoard.selectCard}
              onUpdateCard={taskBoard.updateCard}
              onDeleteCard={taskBoard.removeCard}
              onRefreshCronJobs={() => {
                void taskBoard.refreshSharedTasks();
                void taskBoard.refreshRemoteTasks();
                void taskBoard.refreshCronJobs();
              }}
            />
          }
          playbooksPanel={
            <PlaybooksPanel
              client={client}
              status={status}
              cronEnabled={runtimeSupportsCron}
              agents={state.agents}
              standup={standupController}
              standupHandoff={standupHandoff}
            />
          }
          analyticsPanel={
            <AnalyticsPanel
              client={client}
              status={status}
              approvalsEnabled={runtimeSupportsApprovals}
              agents={state.agents}
              runLog={runLog}
              gatewayUrl={gatewayUrl}
              settingsCoordinator={settingsCoordinator}
              onSelectAgent={(agentId) => {
                handleOpenAgentChat(agentId);
                setActiveSidebarTab("analytics");
              }}
            />
          }
        />
      ) : null}

      <SkillsMarketplaceModal
        open={marketplaceOpen}
        marketplace={marketplace}
        onClose={() => setMarketplaceOpen(false)}
        onSelectAgent={(agentId) => {
          handleOpenAgentChat(agentId);
          setMarketplaceOpen(false);
        }}
        onOpenAgentSettings={(agentId) => {
          handleOpenAgentChat(agentId);
          setMarketplaceOpen(false);
          router.push("/office");
        }}
      />

      {showOnboardingWizard ? (
        <OnboardingWizard
          key={companyCreatedSignal > 0 ? `onboarding-company-created-${companyCreatedSignal}` : "onboarding-default"}
          gatewayConnected={status === "connected"}
          agentCount={state.agents.length}
          gatewayUrl={gatewayUrl}
          token={token}
          onGatewayUrlChange={setGatewayUrl}
          onTokenChange={setToken}
          onConnect={() => {
            void connect();
          }}
          onComplete={() => void handleCompleteOnboarding()}
          completing={onboardingSaving}
          completionError={onboardingSaveError}
          onReturnToOffice={handleCloseOnboarding}
          onOpenCompanyBuilder={handleOpenCompanyBuilder}
          initialStep={companyCreatedSignal > 0 ? "complete" : "welcome"}
          initialCompletedSteps={
            companyCreatedSignal > 0
              ? ["welcome", "prerequisites", "connect", "agents", "company", "complete"]
              : undefined
          }
          createdCompanyName={createdCompanyName}
          companyCreated={companyCreatedSignal > 0}
          connectionError={gatewayError}
          connecting={status === "connecting"}
        />
      ) : null}

      <div
        ref={chatViewportRef}
        data-testid="office-chat-viewport"
        className={`z-30 flex flex-col ${mobileChatOpen
          ? "mobile-chat-viewport bg-[#0e0a04]"
          : "fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] items-end gap-2"
        } ${debugEnabled ? "hidden" : ""}`}
        style={mobileChatOpen ? undefined : {
          right: "var(--office-chat-right)",
          "--office-chat-right": sidebarOpen && !mobileChat
            ? activeSidebarTab === "kanban" ? "min(77rem, calc(100vw - 29rem))"
              : (activeSidebarTab === "hr" && hr.enabled) || activeSidebarTab === "knowledge" ? "min(45rem, calc(100vw - 29rem))" : "28rem"
            : "0.75rem",
        } as CSSProperties}
      >
        {chatOpen && (
          <div
            className={`flex overflow-hidden bg-[#0e0a04] ${mobileChatOpen ? "min-h-0 flex-1 flex-col" : "rounded border border-white/10 shadow-2xl"}`}
            style={mobileChatOpen ? undefined : {
              width: `min(${chatRosterCollapsed ? "680px" : "780px"}, calc(100vw - var(--office-chat-right) - 0.75rem))`,
              height: "min(560px, calc(100vh - 5.5rem))",
            }}
          >
            {mobileChatOpen ? (
              <div className="flex shrink-0 items-center gap-2 border-b border-white/15 px-3 py-1.5">
                <select
                  aria-label={t("Chat agent")}
                  className="min-h-11 min-w-0 flex-1 rounded border border-white/15 bg-slate-950 px-2 text-base text-white"
                  value={selectedChatAgentId ?? ""}
                  onChange={(event) => handleOpenAgentChat(event.target.value)}
                >
                  {!selectedChatAgentId && <option value="" disabled>{t("Select an agent")}</option>}
                  {chatRosterEntries.map((agent) => (
                    <option key={agent.id} value={agent.id}>{agent.name}{agent.kind === "remote" ? ` · ${t("Remote")}` : ""}</option>
                  ))}
                </select>
                <button type="button" className="min-h-11 shrink-0 rounded border border-white/15 px-3 text-sm text-white" onClick={closeChat}>
                  {t("Close chat")}
                </button>
              </div>
            ) : (
            <div
              className={`flex shrink-0 flex-col border-r border-white/10 transition-[width] ${
                chatRosterCollapsed ? "w-12" : "w-52"
              }`}
            >
              <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
                {!chatRosterCollapsed ? (
                  <>
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-widest text-white/60">
                      {t("Agents")}
                    </span>
                    <span className="font-mono text-[10px] text-white/40">
                      {chatRosterEntries.length}
                    </span>
                  </>
                ) : (
                  <span className="mx-auto font-mono text-[10px] text-white/45">
                    {chatRosterEntries.length}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setChatRosterCollapsed((current) => !current)}
                className="mx-2 mt-2 inline-flex items-center justify-center rounded border border-white/10 bg-white/5 px-2 py-2 text-white/65 transition hover:border-white/20 hover:bg-white/10 hover:text-white"
                aria-label={chatRosterCollapsed ? t("Expand agent list") : t("Collapse agent list")}
                title={chatRosterCollapsed ? t("Expand agent list") : t("Collapse agent list")}
              >
                {chatRosterCollapsed ? (
                  <ChevronRight className="h-4 w-4" />
                ) : (
                  <ChevronLeft className="h-4 w-4" />
                )}
              </button>
              <div className="flex-1 overflow-y-auto">
                {chatRosterCollapsed ? (
                  <div className="flex flex-col items-center gap-2 px-1 py-2">
                    {chatRosterEntries.map((agent) => {
                      const isSelected = agent.id === selectedChatAgentId;
                      return (
                        <button
                          key={agent.id}
                          type="button"
                          onClick={() => handleOpenAgentChat(agent.id)}
                          className={`inline-flex h-8 w-8 items-center justify-center rounded border font-mono text-[10px] transition ${
                            isSelected
                              ? "border-cyan-400/45 bg-cyan-950/50 text-cyan-100"
                              : "border-white/10 bg-white/5 text-white/55 hover:border-white/20 hover:bg-white/10 hover:text-white/80"
                          }`}
                          title={agent.name}
                        >
                          {agent.name.slice(0, 1).toUpperCase()}
                        </button>
                      );
                    })}
                  </div>
                ) : chatRosterEntries.length === 0 ? (
                  <div className="px-3 py-4 font-mono text-[11px] text-white/30">
                    {t("No agents.")}
                  </div>
                ) : (
                  chatRosterEntries.map((agent) => {
                    const isSelected = agent.id === selectedChatAgentId;
                    const isRunning = agent.isRunning;
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        onClick={() => handleOpenAgentChat(agent.id)}
                        className={`flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors ${
                          isSelected
                            ? "bg-white/10 text-white"
                            : "text-white/50 hover:bg-white/5 hover:text-white/80"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${isRunning ? "bg-emerald-400" : "bg-white/20"}`}
                        />
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                          {agent.name}
                        </span>
                        {agent.liveSubagentCount ? (
                          <span className="shrink-0 font-mono text-[9px] text-emerald-300">
                            {plural(agent.liveSubagentCount, "{count} subagent", "{count} subagents")}
                          </span>
                        ) : null}
                        {agent.kind === "remote" ? (
                          <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.14em] text-cyan-300/60">
                            {t("Remote")}
                          </span>
                        ) : null}
                        <span className="sr-only">
                          {agent.kind === "remote" ? t("Remote agent") : t("Local agent")}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
            )}

            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {focusedChatAgent ? (
                <AgentChatPanel
                  liveSubagentCount={liveSubagentCounts.get(focusedChatAgent.sessionKey)}
                  key={gatewayUrl}
                  agent={focusedChatAgent.draftScope === undefined || focusedChatAgent.draftScope === gatewayUrl
                    ? focusedChatAgent : { ...focusedChatAgent, draft: "" }}
                  isSelected={false}
                  canSend={status === "connected"}
                  models={gatewayModels}
                  canChangeModel={activeAdapterType !== "hermes-agent" ||
                    client.getLastHello()?.features?.methods?.includes("sessions.patch") === true}
                  canChangeThinking={activeAdapterType !== "hermes-agent" && client.getLastHello()?.adapterType !== "hermes"}
                  pendingExecApprovals={(officeApprovals.pending.approvalsByAgentId[focusedChatAgent.agentId] ?? [])
                    .filter((approval) => !approval.sessionKey || isSameSessionKey(approval.sessionKey, focusedChatAgent.sessionKey))}
                  onResolveExecApproval={officeApprovals.resolve}
                  stopBusy={
                    chatController.stopBusyAgentId === focusedChatAgent.agentId
                  }
                  onLoadMoreHistory={() => {}}
                  onOpenSettings={() =>
                    openAgentEditor(focusedChatAgent.agentId, "IDENTITY.md")
                  }
                  onNewSession={() =>
                    chatController.handleNewSession(focusedChatAgent.agentId)
                  }
                  onModelChange={(value) => {
                    const { agentId, sessionKey, sessionEpoch } = focusedChatAgent;
                    void applySessionSettingMutation({
                      agents: stateRef.current.agents,
                      client: provider, dispatch, agentId, sessionKey, field: "model", value,
                      requireModelConfirmation: activeAdapterType === "hermes-agent",
                      isCurrentSession: () => stateRef.current.agents.some((agent) =>
                        agent.agentId === agentId && agent.sessionKey === sessionKey && agent.sessionEpoch === sessionEpoch),
                    });
                  }}
                  onThinkingChange={(value) =>
                    dispatch({
                      type: "updateAgent",
                      agentId: focusedChatAgent.agentId,
                      patch: { thinkingLevel: value ?? undefined },
                    })
                  }
                  onDraftChange={(value) =>
                    chatController.handleDraftChange(
                      focusedChatAgent.agentId,
                      value,
                    )
                  }
                  onSend={(message) => {
                    void handleChatSend(
                      focusedChatAgent.agentId,
                      focusedChatAgent.sessionKey,
                      message,
                    );
                  }}
                  onRemoveQueuedMessage={(index) =>
                    chatController.removeQueuedMessage(
                      focusedChatAgent.agentId,
                      index,
                    )
                  }
                  onStopRun={() => {
                    void chatController.handleStopRun(
                      focusedChatAgent.agentId,
                      focusedChatAgent.sessionKey,
                    );
                  }}
                  onAvatarShuffle={() =>
                    openAgentEditor(focusedChatAgent.agentId, "avatar")
                  }
                  onVoiceSend={handleVoiceSend}
                />
              ) : focusedRemoteChatTarget && focusedRemoteChatState ? (
                <RemoteAgentChatPanel
                  agentName={focusedRemoteChatTarget.name}
                  canSend={remoteMessagingAvailable}
                  sending={focusedRemoteChatState.sending}
                  handoffing={focusedRemoteChatState.handoffing}
                  draft={focusedRemoteChatState.draft}
                  mode={focusedRemoteChatState.mode}
                  handoffContext={focusedRemoteChatState.handoffContext}
                  handoffDeliverables={focusedRemoteChatState.handoffDeliverables}
                  handoffAcceptance={focusedRemoteChatState.handoffAcceptance}
                  error={focusedRemoteChatState.error}
                  messages={focusedRemoteChatState.messages}
                  disabledReason={remoteMessagingDisabledReason}
                  onDraftChange={(value) => {
                    updateRemoteChatSession(focusedRemoteChatTarget.id, (session) => ({
                      ...session,
                      draft: value,
                      error: null,
                    }));
                  }}
                  onModeChange={(value) => {
                    updateRemoteChatSession(focusedRemoteChatTarget.id, (session) => ({
                      ...session,
                      mode: value,
                      error: null,
                    }));
                  }}
                  onHandoffContextChange={(value) => {
                    updateRemoteChatSession(focusedRemoteChatTarget.id, (session) => ({
                      ...session,
                      handoffContext: value,
                    }));
                  }}
                  onHandoffDeliverablesChange={(value) => {
                    updateRemoteChatSession(focusedRemoteChatTarget.id, (session) => ({
                      ...session,
                      handoffDeliverables: value,
                    }));
                  }}
                  onHandoffAcceptanceChange={(value) => {
                    updateRemoteChatSession(focusedRemoteChatTarget.id, (session) => ({
                      ...session,
                      handoffAcceptance: value,
                    }));
                  }}
                  onSend={(message) => {
                    void handleRemoteAgentChatSend(focusedRemoteChatTarget.id, message);
                  }}
                  onHandoff={(message) => {
                    void handleRemoteAgentHandoff(focusedRemoteChatTarget.id, message);
                  }}
                />
              ) : (
                <div className="flex flex-1 items-center justify-center font-mono text-[12px] text-white/30">
                  {t("Select an agent to chat.")}
                </div>
              )}
            </div>
          </div>
        )}

        {(!mobileChat || (!chatOpen && !sidebarOpen)) && <button
          type="button"
          onClick={() => chatOpen ? closeChat() : setChatOpen(true)}
          className={`flex items-center gap-1.5 rounded border border-amber-700/50 bg-[#0e0a04]/90 px-3 py-1.5 font-mono text-[11px] font-medium tracking-wider text-amber-500/80 shadow-lg backdrop-blur transition-colors hover:border-amber-600/70 hover:text-amber-400 ${mobileChat ? "min-h-11" : ""}`}
        >
          {chatOpen ? (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              <span>{t("HIDE CHAT")}</span>
            </>
          ) : (
            <>
              <MessageSquare className="h-3.5 w-3.5" />
              <span>CHAT</span>
              {runningCount > 0 ? (
                <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-400">
                  {runningCount}
                </span>
              ) : null}
            </>
          )}
        </button>}
      </div>

      {mainVoiceState !== "idle" || mainVoiceError ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center">
          <div
            className={`flex min-w-[220px] items-center gap-3 rounded-full border px-4 py-3 font-mono text-[12px] shadow-2xl backdrop-blur ${
              mainVoiceError
                ? "border-red-500/45 bg-red-950/75 text-red-100"
                : "border-cyan-400/35 bg-black/70 text-white"
            }`}
          >
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-full ${
                mainVoiceState === "recording"
                  ? "bg-red-500/25 text-red-200"
                  : mainVoiceState === "transcribing"
                    ? "bg-cyan-400/20 text-cyan-100"
                    : "bg-white/10 text-white"
              }`}
            >
              <Mic className="h-5 w-5" />
            </div>
            <div className="flex flex-col">
              <span className="text-[10px] uppercase tracking-[0.18em] text-white/55">
                {t("Main agent")}
              </span>
              <span className="text-[12px] font-medium text-white">
                {mainVoiceError
                  ? tError(mainVoiceError)
                  : mainVoiceState === "recording"
                    ? t("Listening. Release Option to send.")
                    : mainVoiceState === "transcribing"
                      ? t("Transcribing your voice note.")
                      : mainVoiceState === "requesting"
                        ? t("Requesting microphone access.")
                        : !mainVoiceSupported
                          ? t("Voice shortcuts are not supported in this browser.")
                          : t("Voice shortcut ready.")}
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {debugEnabled ? (
        <section className="fixed bottom-3 right-3 z-50 max-h-[45vh] w-[560px] overflow-auto rounded border border-slate-700 bg-black/90 p-3 font-mono text-[11px] text-slate-100">
          <div className="mb-2 font-semibold text-cyan-300">{t("office debug")}</div>
          <div className="mb-2 text-slate-400">
            {t("status:")} {status} {t("| agents:")} {state.agents.length}
          </div>
          {debugRows.length === 0 ? (
            <div className="text-slate-500">{t("No debug data yet.")}</div>
          ) : (
            <div className="space-y-2">
              {debugRows.map((row) => (
                <div
                  key={row.agentId}
                  className="rounded border border-slate-800 p-2"
                >
                  <div className="text-cyan-200">
                    {row.name} ({row.agentId})
                  </div>
                  <div>
                    storeStatus={row.storeStatus} runId={row.runId ?? "null"}{" "}
                    inferredRunning=
                    {String(row.inferredRunning)}
                  </div>
                  <div>
                    lastRole={row.lastRole} messages={row.messageCount}
                  </div>
                  <div className="truncate text-slate-400">
                    detectedSession={row.detectedSessionKey || "-"}
                  </div>
                  <div className="truncate text-slate-400">
                    lastText={row.lastText || "-"}
                  </div>
                  <div className="truncate text-slate-500">
                    sessions={row.inspectedSessions || "-"}
                  </div>
                  <div className="text-slate-500">
                    source={row.inferenceSource}
                  </div>
                  <div className="text-slate-500">at={row.at}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}
      {agentEditorAgent ? (
        <AgentEditorModal
          key={`${agentEditorAgent.agentId}:${agentEditorInitialSection}`}
          open
          client={client}
          agents={state.agents}
          agent={agentEditorAgent}
          initialSection={agentEditorInitialSection}
          onClose={() => {
            setAgentEditorAgentId(null);
          }}
          onAvatarSave={handleAvatarProfileSave}
          onRename={async (agentId, name) => {
            if (!client) return false;
            try {
              await renameGatewayAgent({ client, agentId, name });
              dispatch({ type: "updateAgent", agentId, patch: { name } });
              return true;
            } catch {
              return false;
            }
          }}
          onDelete={canDeleteAgent ? handleDeleteAgent : undefined}
          onNavigateAgent={(agentId, section) => {
            openAgentEditor(agentId, section);
          }}
        />
      ) : null}
      <AgentCreateWizardModal
        key={`create-agent-${createAgentWizardNonce}`}
        open={createAgentWizardOpen}
        suggestedName={`Agent ${state.agents.length + 1}`}
        busy={createAgentBusy}
        submitError={createAgentModalError}
        statusLine={createAgentStatusLine}
        onClose={handleCloseCreateAgentWizard}
        onCreateAgent={handleCreateAgentFromIdentity}
        onFinishWizard={handleFinishCreateAgentAvatar}
      />
      <CompanyBuilderModal
        key={`company-builder-${companyBuilderNonce}`}
        open={companyBuilderOpen}
        connected={status === "connected"}
        agentCount={state.agents.length}
        plannerAgentName={plannerAgent?.name ?? null}
        busy={companyBuilderBusy}
        error={companyBuilderError}
        statusLine={companyBuilderStatusLine}
        initialInput={companyBuilderInput}
        initialPlan={lastCompanyPlan}
        onClose={handleCloseCompanyBuilder}
        onClear={handleClearCompanyBuilder}
        onImproveBrief={handleImproveCompanyBrief}
        onGeneratePlan={handleGenerateCompanyPlan}
        onCreateCompany={handleCreateCompanyFromPlan}
      />
    </main>
  );
}
