"use client";

import { formatLocale, t } from "@/i18n";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";

import type { AgentState } from "@/features/agents/state/store";
import {
  sortTaskBoardCards,
  taskBoardReducer,
} from "@/features/office/tasks/taskBoardState";
import { isTaskVisibleForProject } from "@/features/office/tasks/taskProject";
import { formatPlaybookCardDescription } from "@/features/office/tasks/taskPresentation";
import {
  defaultTaskBoardPreference,
  normalizeTaskBoardStatus,
  type TaskBoardCard,
  type TaskBoardExplicitEvent,
  type TaskBoardSource,
  type TaskBoardStatus,
} from "@/features/office/tasks/types";
import type { RunRecord } from "@/features/office/hooks/useRunLog";
import { type OfficeStandupController } from "@/features/office/hooks/useOfficeStandupController";
import { extractText, isHeartbeatPrompt } from "@/lib/text/message-extract";
import {
  listCronJobs,
  type CronJobSummary,
} from "@/lib/cron/types";
import {
  parseAgentIdFromSessionKey,
  type EventFrame,
  type GatewayClient,
  type GatewayStatus,
} from "@/lib/gateway/GatewayClient";
import {
  resolveTaskBoardPreference,
  type StudioTaskBoardPreference,
} from "@/lib/studio/settings";
import type { StudioSettingsCoordinator } from "@/lib/studio/coordinator";
import {
  createGatewayTask,
  deleteGatewayTask,
  getGatewayKanbanTaskDetail,
  isKanbanManagedTaskId,
  isUnsupportedTaskGatewayError,
  KANBAN_TASK_ID_PREFIX,
  listGatewayTasks,
  updateGatewayTask,
  type GatewayTaskRecord,
  type GatewayTaskUpdateInput,
} from "@/lib/tasks/gateway";
import {
  archiveSharedTaskRecord,
  listSharedTaskRecords,
  patchSharedTaskRecord,
  TaskStoreRequestError,
  upsertSharedTaskRecord,
} from "@/lib/tasks/shared-store-client";
import type { SharedTaskRecord } from "@/lib/tasks/shared-store";
import { isObservationalLifecycleFrame } from "@/lib/runtime/officeActivity";
import { randomUUID } from "@/lib/uuid";

const TASK_EVENT_NAMES = new Set([
  "task_created",
  "task_updated",
  "task_status_changed",
  "task_assigned",
  "task_linked_to_run",
  "task_deleted",
  "task_archived",
  "playbook_triggered",
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

const trimOrNull = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
};

const stableIdFragment = (value: string) => {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
};

const truncateTitle = (value: string, fallback: string) => {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  const firstLine = trimmed.split("\n")[0]?.trim() ?? trimmed;
  if (firstLine.length <= 96) return firstLine;
  return `${firstLine.slice(0, 93).trimEnd()}...`;
};

const normalizeTaskRequestText = (value: string) =>
  value
    .replace(/^\s*>\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();

const TASK_REQUEST_PREFIX_RE =
  /^(?:please\s+|pls\s+|can you\s+|could you\s+|would you\s+|will you\s+|i need you to\s+|help me\s+|let'?s\s+)/i;

const TASK_REQUEST_VERB_RE =
  /\b(?:re[sc]?[ea]rch|check|find|look up|search|summarize|review|analy[sz]e|investigate|create|build|make|write|draft|plan|prepare|generate|fix|update|implement|refactor|debug|compare|collect|compile|send|schedule|call|message|reply|respond|explain|walk through|show me|give me|tell me|look into|set up|setup|deploy|configure|test|monitor|fetch|download|upload|add|remove|delete|clean|install|run|execute|list|describe|outline|figure out|sort out)\b/i;

const CONVERSATIONAL_MESSAGE_RE =
  /^(?:\?+|hi|hello|hey|yo|sup|ping|test|are you there|you there|still there|ok|okay|k|kk|yes|yeah|yep|no|nope|nah|thanks|thank you|thx|cool|nice|great|awesome|sounds good|got it|understood|roger|lol|what'?s up|how are you|good morning|good afternoon|good evening)[!.? ]*$/i;

const CONVERSATIONAL_QUESTION_RE =
  /^(?:are you there|you there|still there|can you hear me|hello\??|hi\??|how are you|what'?s up)[!.? ]*$/i;

export const isActionableTaskRequest = (value: string): boolean => {
  const text = normalizeTaskRequestText(value);
  if (!text) return false;
  if (isHeartbeatPrompt(text)) return false;

  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();

  if (!/[a-z0-9]/i.test(normalized)) return false;
  if (CONVERSATIONAL_MESSAGE_RE.test(normalized)) return false;
  if (CONVERSATIONAL_QUESTION_RE.test(normalized)) return false;
  if (normalized.length <= 3) return false;

  if (TASK_REQUEST_PREFIX_RE.test(normalized)) return true;
  if (TASK_REQUEST_VERB_RE.test(normalized)) return true;

  const words = normalized.split(" ").filter(Boolean);
  if (words.length <= 2) return false;

  if (
    /^(?:what|which|who|where|when|why|how)\b/.test(normalized) &&
    !/\b(?:status|progress|issue|problem|error|bug|latest|news|docs|documentation|plan|report|summary)\b/.test(
      normalized,
    )
  ) {
    return false;
  }

  // Enough substance to be a real request.
  if (words.length >= 4) return true;

  return /[?.!]$/.test(normalized) && words.length >= 3;
};

const makeCard = (
  input: Partial<TaskBoardCard> & Pick<TaskBoardCard, "id" | "title">,
): TaskBoardCard => {
  const nowIso = new Date().toISOString();
  return {
    id: input.id,
    title: input.title.trim() ? input.title : "Untitled task",
    project: input.project ?? null,
    description: input.description ?? "",
    status: input.status ?? "inbox",
    source: input.source ?? "hermes3d_manual",
    sourceEventId: input.sourceEventId ?? null,
    assignedAgentId: input.assignedAgentId ?? null,
    createdAt: input.createdAt ?? nowIso,
    updatedAt: input.updatedAt ?? nowIso,
    playbookJobId: input.playbookJobId ?? null,
    runId: input.runId ?? null,
    channel: input.channel ?? null,
    externalThreadId: input.externalThreadId ?? null,
    lastActivityAt: input.lastActivityAt ?? null,
    notes: input.notes ? [...input.notes] : [],
    isArchived: input.isArchived ?? false,
    isInferred: input.isInferred ?? false,
    model: input.model ?? null,
    skills: input.skills ? [...input.skills] : [],
    subagentCount: input.subagentCount ?? 0,
    scheduledFor: input.scheduledFor ?? null,
    learnedSkill: input.learnedSkill ?? false,
  };
};

const resolveAgentIdFromSession = (
  agents: AgentState[],
  sessionKey: string | null,
): string | null => {
  const trimmed = sessionKey?.trim() ?? "";
  if (!trimmed) return null;
  return (
    agents.find((agent) => agent.sessionKey === trimmed)?.agentId ??
    parseAgentIdFromSessionKey(trimmed)
  );
};

export const parseExplicitTaskEvent = (
  event: EventFrame,
): TaskBoardExplicitEvent | null => {
  if (!TASK_EVENT_NAMES.has(event.event)) return null;
  const payload = isRecord(event.payload) ? event.payload : {};
  const taskId =
    trimOrNull(payload.taskId) ??
    trimOrNull(payload.id) ??
    (event.event === "playbook_triggered"
      ? (trimOrNull(payload.playbookJobId) ?? trimOrNull(payload.jobId))
      : null);
  if (!taskId) return null;
  const sourceEventId = `${event.event}:${event.seq ?? stableIdFragment(JSON.stringify(payload))}`;
  return {
    kind: event.event as TaskBoardExplicitEvent["kind"],
    frame: event,
    taskId,
    title: trimOrNull(payload.title) ?? trimOrNull(payload.name),
    description: trimOrNull(payload.description) ?? trimOrNull(payload.text),
    status: normalizeTaskBoardStatus(payload.status),
    assignedAgentId:
      trimOrNull(payload.assignedAgentId) ??
      trimOrNull(payload.agentId) ??
      null,
    playbookJobId:
      trimOrNull(payload.playbookJobId) ?? trimOrNull(payload.jobId) ?? null,
    runId: trimOrNull(payload.runId),
    channel: trimOrNull(payload.channel),
    externalThreadId:
      trimOrNull(payload.externalThreadId) ??
      trimOrNull(payload.threadId) ??
      trimOrNull(payload.conversationId),
    occurredAt:
      trimOrNull(payload.occurredAt) ??
      trimOrNull(payload.timestamp) ??
      new Date().toISOString(),
    sourceEventId,
    archived:
      event.event === "task_archived" || event.event === "task_deleted"
        ? true
        : undefined,
  };
};

const buildCardFromExplicitEvent = (
  explicit: TaskBoardExplicitEvent,
  existing?: TaskBoardCard | null,
): TaskBoardCard => {
  const fallbackTitle =
    explicit.kind === "playbook_triggered" ? "Triggered playbook task" : "Task";
  return makeCard({
    ...(existing ?? {}),
    id: explicit.taskId,
    title: explicit.title ?? existing?.title ?? fallbackTitle,
    description: explicit.description ?? existing?.description ?? "",
    status:
      explicit.status ??
      existing?.status ??
      (explicit.kind === "playbook_triggered" ? "scheduled" : "inbox"),
    source:
      explicit.kind === "playbook_triggered" ? "playbook" : "hermes_event",
    sourceEventId: explicit.sourceEventId,
    assignedAgentId:
      explicit.assignedAgentId ?? existing?.assignedAgentId ?? null,
    createdAt: existing?.createdAt ?? explicit.occurredAt,
    updatedAt: explicit.occurredAt,
    playbookJobId: explicit.playbookJobId ?? existing?.playbookJobId ?? null,
    runId: explicit.runId ?? existing?.runId ?? null,
    channel: explicit.channel ?? existing?.channel ?? null,
    externalThreadId:
      explicit.externalThreadId ?? existing?.externalThreadId ?? null,
    lastActivityAt: explicit.occurredAt,
    notes: existing?.notes ?? [],
    isArchived: explicit.archived ?? existing?.isArchived ?? false,
    isInferred: false,
  });
};

const buildCardFromGatewayTask = (
  task: GatewayTaskRecord,
  existing?: TaskBoardCard | null,
): TaskBoardCard =>
  makeCard({
    ...(existing ?? {}),
    id: task.id,
    title: task.title,
    description: task.description ?? existing?.description ?? "",
    status: task.status,
    source: task.source ?? existing?.source ?? "hermes_event",
    sourceEventId: task.sourceEventId ?? existing?.sourceEventId ?? null,
    assignedAgentId: task.assignedAgentId ?? existing?.assignedAgentId ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    playbookJobId: task.playbookJobId ?? existing?.playbookJobId ?? null,
    runId: task.runId ?? existing?.runId ?? null,
    channel: task.channel ?? existing?.channel ?? null,
    externalThreadId:
      task.externalThreadId ?? existing?.externalThreadId ?? null,
    lastActivityAt:
      task.lastActivityAt ?? existing?.lastActivityAt ?? task.updatedAt,
    notes: task.notes ?? existing?.notes ?? [],
    isArchived: task.archived ?? existing?.isArchived ?? false,
    isInferred: false,
  });

const buildCardFromSharedTaskRecord = (
  task: SharedTaskRecord,
  existing?: TaskBoardCard | null,
): TaskBoardCard =>
  makeCard({
    ...(existing ?? {}),
    id: task.id,
    title: task.title,
    project: task.project === undefined ? existing?.project ?? null : task.project,
    description: task.description ?? existing?.description ?? "",
    status: task.status,
    source: task.source ?? existing?.source ?? "hermes3d_manual",
    sourceEventId: task.sourceEventId ?? existing?.sourceEventId ?? null,
    assignedAgentId: task.assignedAgentId ?? existing?.assignedAgentId ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    playbookJobId: task.playbookJobId ?? existing?.playbookJobId ?? null,
    runId: task.runId ?? existing?.runId ?? null,
    channel: task.channel ?? existing?.channel ?? null,
    externalThreadId:
      task.externalThreadId ?? existing?.externalThreadId ?? null,
    lastActivityAt:
      task.lastActivityAt ?? existing?.lastActivityAt ?? task.updatedAt,
    notes: task.notes ?? existing?.notes ?? [],
    isArchived: task.isArchived ?? existing?.isArchived ?? false,
    isInferred: false,
  });

const cardTextKey = (card: Pick<TaskBoardCard, "title" | "assignedAgentId">) =>
  `${card.assignedAgentId ?? "-"}:${normalizeTaskRequestText(card.title).toLowerCase()}`;

const matchesExplicitCard = (
  candidate: TaskBoardCard,
  explicitCard: TaskBoardCard,
) => {
  if (candidate.id === explicitCard.id) return true;
  if (
    candidate.sourceEventId &&
    explicitCard.sourceEventId &&
    candidate.sourceEventId === explicitCard.sourceEventId
  ) {
    return true;
  }
  if (
    candidate.externalThreadId &&
    explicitCard.externalThreadId &&
    candidate.externalThreadId === explicitCard.externalThreadId
  ) {
    return true;
  }
  return cardTextKey(candidate) === cardTextKey(explicitCard);
};

const deriveChatRequestCard = (
  event: EventFrame,
  agents: AgentState[],
  options: {
    source: TaskBoardSource;
    isInferred: boolean;
  },
): TaskBoardCard | null => {
  if (event.event !== "chat") return null;
  const payload = isRecord(event.payload) ? event.payload : {};
  const sessionKey = trimOrNull(payload.sessionKey);
  const message = isRecord(payload.message) ? payload.message : null;
  const role = trimOrNull(message?.role);
  if (role !== "user") return null;
  const text = normalizeTaskRequestText(extractText(message)?.trim() ?? "");
  if (!isActionableTaskRequest(text)) return null;
  const agentId = resolveAgentIdFromSession(agents, sessionKey);
  if (!agentId) return null;
  const sequence = trimOrNull(payload.seq) ?? String(payload.seq ?? "");
  const id = `chat:${sessionKey ?? agentId}:${sequence || stableIdFragment(text)}`;
  const timestamp =
    trimOrNull((message ?? payload).timestamp) ??
    trimOrNull((message ?? payload).createdAt) ??
    new Date().toISOString();
  return makeCard({
    id,
    title: truncateTitle(text, "Incoming request"),
    description: text,
    status: "inbox",
    sourceEventId: id,
    assignedAgentId: agentId,
    createdAt: timestamp,
    updatedAt: timestamp,
    runId: trimOrNull(payload.runId),
    channel: trimOrNull(payload.channel),
    externalThreadId:
      trimOrNull(payload.threadId) ??
      trimOrNull(payload.conversationId) ??
      sessionKey,
    lastActivityAt: timestamp,
    source: options.source,
    isInferred: options.isInferred,
  });
};

export const deriveRecoveredAgentRequestCard = (
  agent: AgentState,
): TaskBoardCard | null => {
  const transcriptEntries = Array.isArray(agent.transcriptEntries)
    ? agent.transcriptEntries
    : [];
  for (let index = transcriptEntries.length - 1; index >= 0; index -= 1) {
    const entry = transcriptEntries[index];
    if (!entry || entry.role !== "user") continue;
    const text = normalizeTaskRequestText(entry.text);
    if (!isActionableTaskRequest(text)) continue;
    const timestamp =
      typeof entry.timestampMs === "number" &&
      Number.isFinite(entry.timestampMs)
        ? new Date(entry.timestampMs).toISOString()
        : typeof agent.lastActivityAt === "number" &&
            Number.isFinite(agent.lastActivityAt)
          ? new Date(agent.lastActivityAt).toISOString()
          : new Date().toISOString();
    const requestKey = `history:${agent.sessionKey}:${entry.sequenceKey}`;
    return makeCard({
      id: requestKey,
      title: truncateTitle(text, "Recovered request"),
      description: text,
      status: "inbox",
      source: "hermes_event",
      sourceEventId: requestKey,
      assignedAgentId: agent.agentId,
      createdAt: timestamp,
      updatedAt: timestamp,
      runId: entry.runId ?? agent.runId,
      externalThreadId: agent.sessionKey,
      lastActivityAt: timestamp,
      isInferred: false,
    });
  }

  const fallbackText = normalizeTaskRequestText(
    agent.lastUserMessage?.trim() ?? "",
  );
  if (!isActionableTaskRequest(fallbackText)) return null;
  const fallbackTimestamp =
    typeof agent.lastActivityAt === "number" &&
    Number.isFinite(agent.lastActivityAt)
      ? new Date(agent.lastActivityAt).toISOString()
      : new Date().toISOString();
  const fallbackKey = `history:${agent.sessionKey}:fallback:${stableIdFragment(
    `${fallbackText}:${fallbackTimestamp}`,
  )}`;
  return makeCard({
    id: fallbackKey,
    title: truncateTitle(fallbackText, "Recovered request"),
    description: fallbackText,
    status: "inbox",
    source: "hermes_event",
    sourceEventId: fallbackKey,
    assignedAgentId: agent.agentId,
    createdAt: fallbackTimestamp,
    updatedAt: fallbackTimestamp,
    runId: agent.runId,
    externalThreadId: agent.sessionKey,
    lastActivityAt: fallbackTimestamp,
    isInferred: false,
  });
};

export const deriveFallbackChatCard = (
  event: EventFrame,
  agents: AgentState[],
): TaskBoardCard | null =>
  deriveChatRequestCard(event, agents, {
    source: "fallback_inferred",
    isInferred: true,
  });

export const deriveLiveSessionTaskCard = (
  event: EventFrame,
  agents: AgentState[],
): TaskBoardCard | null =>
  deriveChatRequestCard(event, agents, {
    source: "hermes_event",
    isInferred: false,
  });

export type AgentLifecycleCardEffect =
  | {
      kind: "update";
      cardId: string;
      patch: Partial<TaskBoardCard>;
    }
  | {
      kind: "create_inferred";
      card: TaskBoardCard;
    };

/**
 * Decide what an `agent` lifecycle frame should do to the board.
 *
 * Returns `null` whenever nothing may be written. Pure so the feedback-loop
 * rules can be asserted directly in tests.
 */
export const planAgentLifecycleCardEffect = (input: {
  event: EventFrame;
  agents: AgentState[];
  cards: TaskBoardCard[];
}): AgentLifecycleCardEffect | null => {
  const { event, agents, cards } = input;
  if (event.event !== "agent") return null;
  // Display telemetry observes work; it never drives task state.
  if (isObservationalLifecycleFrame(event)) return null;

  const payload = isRecord(event.payload) ? event.payload : {};
  const sessionKey = trimOrNull(payload.sessionKey);
  const runId = trimOrNull(payload.runId);
  const data = isRecord(payload.data) ? payload.data : {};
  const phase = trimOrNull(data.phase);
  const agentId = resolveAgentIdFromSession(agents, sessionKey);
  if (!agentId || !runId || !phase) return null;

  const candidate = selectAgentEventCard(cards, agentId, runId);

  if (!candidate) {
    if (phase !== "start") return null;
    // Hermes started an agent run -- trust that as the classification signal.
    const agent = agents.find((a) => a.agentId === agentId);
    const userText = normalizeTaskRequestText(
      agent?.lastUserMessage?.trim() ?? "",
    );
    if (!userText) return null;
    const nowIso = new Date().toISOString();
    const cardId = `run:${sessionKey ?? agentId}:${runId}`;
    return {
      kind: "create_inferred",
      card: makeCard({
        id: cardId,
        title: truncateTitle(userText, "Incoming request"),
        description: userText,
        status: "working",
        source: "hermes_event",
        sourceEventId: cardId,
        assignedAgentId: agentId,
        createdAt: nowIso,
        updatedAt: nowIso,
        runId,
        externalThreadId: sessionKey,
        lastActivityAt: nowIso,
        isInferred: true,
      }),
    };
  }

  const nextStatus =
    phase === "start"
      ? "working"
      : phase === "error"
        ? "needs_attention"
        : phase === "end"
          ? "done"
          : null;
  if (!nextStatus) return null;
  return {
    kind: "update",
    cardId: candidate.id,
    patch: {
      runId,
      status: nextStatus,
      lastActivityAt: new Date().toISOString(),
    },
  };
};

export const syncCardWithLinkedRun = (
  card: TaskBoardCard,
  runLog: RunRecord[],
): TaskBoardCard => {
  if (isKanbanManagedTaskId(card.id)) return card;
  if (!card.runId) return card;
  const run = runLog.find((entry) => entry.runId === card.runId);
  if (!run) return card;
  const status: TaskBoardStatus =
    run.endedAt === null
      ? "working"
      : run.outcome === "error"
        ? "needs_attention"
        : "done";
  const updatedAt = new Date(run.endedAt ?? run.startedAt).toISOString();
  const assignedAgentId = card.assignedAgentId ?? run.agentId;
  // Keep the card stable when the linked run has the same state and timestamp.
  if (
    card.assignedAgentId === assignedAgentId &&
    card.status === status &&
    card.updatedAt === updatedAt &&
    card.lastActivityAt === updatedAt
  ) {
    return card;
  }
  return {
    ...card,
    assignedAgentId,
    status,
    updatedAt,
    lastActivityAt: updatedAt,
  };
};

export const syncCardWithAgent = (
  card: TaskBoardCard,
  agents: AgentState[],
): TaskBoardCard => {
  if (isKanbanManagedTaskId(card.id)) return card;
  if (!card.assignedAgentId) return card;
  const agent = agents.find((entry) => entry.agentId === card.assignedAgentId);
  if (!agent) return card;
  if (agent.awaitingUserInput && card.status !== "done") {
    const lastActivityAt = agent.lastActivityAt == null
      ? card.lastActivityAt
      : new Date(agent.lastActivityAt).toISOString();
    if (card.status === "needs_attention" && card.lastActivityAt === lastActivityAt) {
      return card;
    }
    return {
      ...card,
      status: "needs_attention",
      lastActivityAt: lastActivityAt ?? card.updatedAt,
    };
  }
  return card;
};

export const selectAgentEventCard = (
  cards: TaskBoardCard[],
  agentId: string,
  runId: string,
): TaskBoardCard | undefined =>
  cards
    .filter(
      (card) =>
        !isKanbanManagedTaskId(card.id) &&
        card.assignedAgentId === agentId &&
        !card.isArchived &&
        (card.runId === runId || (!card.runId && card.status !== "done")),
    )
    .sort(
      (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
    )[0];

const compareDuplicatePriority = (
  left: TaskBoardCard,
  right: TaskBoardCard,
) => {
  const leftDone = left.status === "done" ? 1 : 0;
  const rightDone = right.status === "done" ? 1 : 0;
  if (leftDone !== rightDone) return rightDone - leftDone;
  const leftActive = left.status === "working" ? 1 : 0;
  const rightActive = right.status === "working" ? 1 : 0;
  if (leftActive !== rightActive) return rightActive - leftActive;
  return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
};

const buildPlaybookCards = (
  jobs: CronJobSummary[],
  existingCards: TaskBoardCard[],
): TaskBoardCard[] =>
  jobs.map((job) => {
    const existing =
      existingCards.find((card) => card.playbookJobId === job.id) ??
      existingCards.find((card) => card.id === `playbook:${job.id}`) ??
      null;
    const jobState = job.state ?? {};
    const inferredStatus: TaskBoardStatus = jobState.runningAtMs
      ? "working"
      : jobState.lastStatus === "error"
        ? "needs_attention"
        : existing?.status === "done"
          ? "done"
          : "scheduled";
    return makeCard({
      ...(existing ?? {}),
      id: existing?.id ?? `playbook:${job.id}`,
      title: existing?.title ?? job.name,
      description: existing?.description || formatPlaybookCardDescription(job, "en"),
      status: inferredStatus,
      source: "playbook",
      sourceEventId: existing?.sourceEventId ?? `cron:${job.id}`,
      assignedAgentId: existing?.assignedAgentId ?? job.agentId ?? null,
      createdAt: existing?.createdAt ?? new Date(job.updatedAtMs).toISOString(),
      updatedAt: new Date(job.updatedAtMs).toISOString(),
      playbookJobId: job.id,
      runId: existing?.runId ?? null,
      channel: existing?.channel ?? null,
      externalThreadId: existing?.externalThreadId ?? null,
      lastActivityAt: new Date(
        jobState.runningAtMs ?? jobState.lastRunAtMs ?? job.updatedAtMs,
      ).toISOString(),
      notes: existing?.notes ?? [],
      isArchived: existing?.isArchived ?? false,
      isInferred: true,
    });
  });

const buildStandupSeedCards = (
  standup: OfficeStandupController,
  existingCards: TaskBoardCard[],
): TaskBoardCard[] => {
  const config = standup.config;
  if (!config) return [];
  return Object.entries(config.manualByAgentId)
    .map(([agentId, entry]) => {
      const title = entry.currentTask.trim();
      const note = entry.note.trim();
      const blockers = entry.blockers.trim();
      if (!title && !note && !blockers) return null;
      const existing =
        existingCards.find((card) => card.id === `standup:${agentId}`) ?? null;
      const notes = [note, ...normalizeNoteLines(existing?.notes ?? [])];
      return makeCard({
        ...(existing ?? {}),
        id: existing?.id ?? `standup:${agentId}`,
        title:
          existing?.title ??
          truncateTitle(title || note || blockers, "Standup task"),
        description:
          existing?.description ||
          [title, blockers ? `Blockers: ${blockers}` : "", note]
            .filter(Boolean)
            .join("\n"),
        status:
          blockers.length > 0
            ? "needs_attention"
            : existing?.status === "done"
              ? "done"
              : (existing?.status ?? "inbox"),
        source: "fallback_inferred",
        sourceEventId: existing?.sourceEventId ?? `standup:${agentId}`,
        assignedAgentId: agentId,
        createdAt:
          existing?.createdAt ?? entry.updatedAt ?? new Date().toISOString(),
        updatedAt:
          entry.updatedAt ?? existing?.updatedAt ?? new Date().toISOString(),
        playbookJobId: existing?.playbookJobId ?? null,
        runId: existing?.runId ?? null,
        channel: existing?.channel ?? null,
        externalThreadId: existing?.externalThreadId ?? null,
        lastActivityAt: entry.updatedAt ?? existing?.lastActivityAt ?? null,
        notes,
        isArchived: existing?.isArchived ?? false,
        isInferred: true,
      });
    })
    .filter((card): card is TaskBoardCard => Boolean(card));
};

const normalizeNoteLines = (notes: string[]) =>
  notes
    .map((note) => note.trim())
    .filter(Boolean)
    .slice(0, 8);

type TaskCaptureDebugState = {
  lastStatus: "idle" | "detected" | "persisted" | "failed" | "unsupported";
  lastUpdatedAt: string | null;
  lastTitle: string | null;
  lastTaskId: string | null;
  lastSessionKey: string | null;
  lastMessage: string | null;
  detectedCount: number;
};

const buildActiveRunOptions = (runs: RunRecord[]) =>
  runs
    .filter((run) => run.endedAt === null)
    .map((run) => ({
      runId: run.runId,
      agentId: run.agentId,
      label: `${run.agentName} · ${t(run.trigger).toUpperCase()} · ${new Date(
        run.startedAt,
      ).toLocaleTimeString(formatLocale())}`,
    }));

export const isInferredGatewayDuplicateCandidate = (card: TaskBoardCard): boolean =>
  !card.isArchived && card.source === "hermes_event" && !isKanbanManagedTaskId(card.id);

const TASK_TEXT_FIELDS = ["title", "description"] as const;
type TaskTextDraft = Partial<Record<(typeof TASK_TEXT_FIELDS)[number], { value: string }>>;

export const useTaskBoardController = ({
  gatewayUrl,
  settingsCoordinator,
  client,
  status,
  cronEnabled = true,
  nativeKanban = false,
  activeProject = null,
  projectReady = true,
  agents,
  runLog,
  standup,
}: {
  gatewayUrl: string;
  settingsCoordinator: StudioSettingsCoordinator;
  client: GatewayClient;
  status: GatewayStatus;
  cronEnabled?: boolean;
  nativeKanban?: boolean;
  activeProject?: string | null;
  projectReady?: boolean;
  agents: AgentState[];
  runLog: RunRecord[];
  standup: OfficeStandupController;
}) => {
  const [state, dispatch] = useReducer(
    taskBoardReducer,
    defaultTaskBoardPreference(),
  );
  const stateRef = useRef(state);
  const hydratedRef = useRef(false);
  const nativeBoardRef = useRef<{ gatewayUrl: string; board: string } | null>(null);
  const [verifiedNativeGateway, setVerifiedNativeGateway] = useState<string | null>(null);
  const nativeRevisionRef = useRef(0);
  const nativeCreateBusyRef = useRef(false);
  const recoveredAgentRequestKeyRef = useRef<Record<string, string>>({});
  const [loadedGatewayUrl, setLoadedGatewayUrl] = useState<string | null>(null);
  const loading = loadedGatewayUrl !== gatewayUrl;
  const [cronJobs, setCronJobs] = useState<CronJobSummary[]>([]);
  const [cronLoading, setCronLoading] = useState(false);
  const [cronError, setCronError] = useState<string | null>(null);
  const [sharedTasksLoading, setSharedTasksLoading] = useState(false);
  const [sharedTasksError, setSharedTasksError] = useState<string | null>(null);
  const [sharedTasksSupported, setSharedTasksSupported] = useState(true);
  const [taskCaptureDebug, setTaskCaptureDebug] =
    useState<TaskCaptureDebugState>({
      lastStatus: "idle",
      lastUpdatedAt: null,
      lastTitle: null,
      lastTaskId: null,
      lastSessionKey: null,
      lastMessage: null,
      detectedCount: 0,
    });
  const [gatewayTasksLoading, setGatewayTasksLoading] = useState(false);
  const [gatewayTasksError, setGatewayTasksError] = useState<string | null>(
    null,
  );
  const [gatewayTasksSupported, setGatewayTasksSupported] = useState<
    "unknown" | "supported" | "unsupported"
  >("unknown");
  const taskWrites = useRef(new Map<string, Promise<void>>());
  const writeEpoch = useRef(0);
  const [textDrafts, setTextDrafts] = useState(new Map<string, TaskTextDraft>());
  const textDraftRef = useRef(new Map<string, TaskTextDraft>());
  const publishDraft = useCallback((key: string, next: TaskTextDraft) => {
    if (Object.keys(next).length > 0) textDraftRef.current.set(key, next);
    else textDraftRef.current.delete(key);
    setTextDrafts(new Map(textDraftRef.current));
  }, []);
  const queueTaskWrite = useCallback((key: string, write: () => Promise<void>) => {
    const next = (taskWrites.current.get(key) ?? Promise.resolve()).then(async () => {
      writeEpoch.current += 1;
      try {
        await write();
      } finally {
        writeEpoch.current += 1;
      }
    });
    const tail = next.catch(() => {});
    taskWrites.current.set(key, tail);
    void tail.then(() => {
      if (taskWrites.current.get(key) === tail) taskWrites.current.delete(key);
    });
    return next;
  }, []);
  const sharedRefreshInFlightRef = useRef(false);
  const lastPersistedTaskBoardSnapshotRef = useRef<string | null>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const archiveMatchingInferredCards = useCallback(
    (explicitCard: TaskBoardCard) => {
      for (const card of stateRef.current.cards) {
        if (!card.isInferred || card.isArchived) continue;
        if (!matchesExplicitCard(card, explicitCard)) continue;
        dispatch({
          type: "update",
          cardId: card.id,
          patch: {
            isArchived: true,
            updatedAt: explicitCard.updatedAt,
          },
        });
      }
    },
    [],
  );

  const applyGatewayTaskRecord = useCallback(
    (task: GatewayTaskRecord) => {
      const existing =
        stateRef.current.cards.find((card) => card.id === task.id) ?? null;
      const nextCard = buildCardFromGatewayTask(task, existing);
      dispatch({ type: "upsert", card: nextCard });
      archiveMatchingInferredCards(nextCard);
      return nextCard;
    },
    [archiveMatchingInferredCards],
  );

  const applySharedTaskRecord = useCallback(
    (task: SharedTaskRecord) => {
      const existing =
        stateRef.current.cards.find((card) => card.id === task.id) ?? null;
      const nextCard = buildCardFromSharedTaskRecord(task, existing);
      dispatch({ type: "upsert", card: nextCard });
      archiveMatchingInferredCards(nextCard);
      return nextCard;
    },
    [archiveMatchingInferredCards],
  );

  const persistLiveSessionTask = useCallback(
    async (task: TaskBoardCard) => {
      if (!sharedTasksSupported) return;
      try {
        const saved = await upsertSharedTaskRecord({
          ...task,
          id: task.id,
          title: task.title,
          source: "hermes_event",
          sourceEventId: task.sourceEventId ?? task.id,
          isInferred: false,
        });
        applySharedTaskRecord(saved);
        setTaskCaptureDebug((current) => ({
          ...current,
          lastStatus: "persisted",
          lastUpdatedAt: saved.updatedAt,
          lastTitle: saved.title,
          lastTaskId: saved.id,
          lastSessionKey: saved.externalThreadId,
          lastMessage: t("Inbound request persisted to shared task store."),
        }));
      } catch (error) {
        if (error instanceof TaskStoreRequestError && error.status === 404) {
          setSharedTasksSupported(false);
          setSharedTasksError(
            t("Shared task store route is unavailable. Restart the dev server to enable task sync."),
          );
          setTaskCaptureDebug((current) => ({
            ...current,
            lastStatus: "unsupported",
            lastUpdatedAt: new Date().toISOString(),
            lastTitle: task.title,
            lastTaskId: task.id,
            lastSessionKey: task.externalThreadId,
            lastMessage: t("Shared task store route is unavailable."),
          }));
          return;
        }
        setSharedTasksError(
          error instanceof Error
            ? error.message
            : t("Failed to sync live request into shared task store."),
        );
        setTaskCaptureDebug((current) => ({
          ...current,
          lastStatus: "failed",
          lastUpdatedAt: new Date().toISOString(),
          lastTitle: task.title,
          lastTaskId: task.id,
          lastSessionKey: task.externalThreadId,
          lastMessage:
            error instanceof Error
              ? error.message
              : t("Failed to sync live request into shared task store."),
        }));
      }
    },
    [applySharedTaskRecord, sharedTasksSupported],
  );

  useEffect(() => {
    let cancelled = false;
    hydratedRef.current = false;
    setLoadedGatewayUrl(null);
    const task = async () => {
      const settings = await settingsCoordinator.loadSettings({ maxAgeMs: 0 });
      const preference: StudioTaskBoardPreference = settings
        ? resolveTaskBoardPreference(settings, gatewayUrl)
        : defaultTaskBoardPreference();
      if (cancelled) return;
      dispatch({ type: "hydrate", preference });
      hydratedRef.current = true;
      setLoadedGatewayUrl(gatewayUrl);
    };
    void task().catch((error) => {
      if (cancelled) return;
      console.error("Failed to load task board settings.", error);
      dispatch({ type: "hydrate", preference: defaultTaskBoardPreference() });
      hydratedRef.current = true;
      setLoadedGatewayUrl(gatewayUrl);
    });
    return () => {
      cancelled = true;
    };
  }, [gatewayUrl, settingsCoordinator]);

  useEffect(() => {
    if (loading || !hydratedRef.current || !gatewayUrl.trim()) return;
    const nextSnapshot = JSON.stringify({
      gatewayUrl,
      cards: state.cards,
      selectedCardId: state.selectedCardId,
    });
    if (lastPersistedTaskBoardSnapshotRef.current === nextSnapshot) {
      return;
    }
    lastPersistedTaskBoardSnapshotRef.current = nextSnapshot;
    settingsCoordinator.schedulePatch(
      {
        taskBoard: {
          [gatewayUrl]: {
            cards: state.cards,
            selectedCardId: state.selectedCardId,
          },
        },
      },
      150,
    );
  }, [gatewayUrl, loading, settingsCoordinator, state.cards, state.selectedCardId]);

  const refreshCronJobs = useCallback(async () => {
    if (!cronEnabled || status !== "connected") {
      setCronJobs([]);
      setCronError(null);
      setCronLoading(false);
      return;
    }
    setCronLoading(true);
    setCronError(null);
    try {
      const result = await listCronJobs(client, { includeDisabled: true });
      setCronJobs(result.jobs);
    } catch (error) {
      setCronError(
        error instanceof Error ? error.message : t("Failed to load playbooks."),
      );
    } finally {
      setCronLoading(false);
    }
  }, [client, cronEnabled, status]);

  const refreshSharedTasks = useCallback(async () => {
    if (!hydratedRef.current) return;
    if (!sharedTasksSupported) {
      setSharedTasksLoading(false);
      return;
    }
    if (sharedRefreshInFlightRef.current) return;
    sharedRefreshInFlightRef.current = true;
    setSharedTasksLoading(true);
    setSharedTasksError(null);
    const readEpoch = writeEpoch.current;
    try {
      const tasks = await listSharedTaskRecords();
      if (readEpoch !== writeEpoch.current) return;
      setSharedTasksSupported(true);
      for (const task of tasks) {
        applySharedTaskRecord(task);
      }
    } catch (error) {
      if (error instanceof TaskStoreRequestError && error.status === 404) {
        setSharedTasksSupported(false);
        setSharedTasksError(
          t("Shared task store route is unavailable. Restart the dev server to enable task sync."),
        );
        return;
      }
      setSharedTasksError(
        error instanceof Error
          ? error.message
          : t("Failed to load shared task store."),
      );
    } finally {
      sharedRefreshInFlightRef.current = false;
      setSharedTasksLoading(false);
    }
  }, [applySharedTaskRecord, sharedTasksSupported]);

  const refreshRemoteTasks = useCallback(async () => {
    if (status !== "connected") {
      nativeBoardRef.current = null;
      setVerifiedNativeGateway(null);
      nativeRevisionRef.current += 1;
      setGatewayTasksLoading(false);
      setGatewayTasksError(null);
      return;
    }
    if (!hydratedRef.current) return;
    setGatewayTasksLoading(true);
    setGatewayTasksError(null);
    const revision = nativeRevisionRef.current;
    const readEpoch = writeEpoch.current;
    try {
      const result = await listGatewayTasks(client, { includeArchived: true });
      if (revision !== nativeRevisionRef.current || readEpoch !== writeEpoch.current) return;
      setGatewayTasksSupported("supported");
      if (nativeKanban) {
        if (!result.board || !Array.isArray(result.tasks)) throw new Error(t("Hermes did not confirm the active Kanban board."));
        nativeBoardRef.current = { gatewayUrl, board: result.board };
        setVerifiedNativeGateway(gatewayUrl);
        const existing = new Map(stateRef.current.cards.map((card) => [card.id, card]));
        const cards = result.tasks.map((task) => buildCardFromGatewayTask(task, existing.get(task.id) ?? null));
        dispatch({ type: "replaceKanban", cards });
        cards.forEach(archiveMatchingInferredCards);
      } else {
        for (const task of result.tasks) applyGatewayTaskRecord(task);
      }
    } catch (error) {
      if (revision !== nativeRevisionRef.current || readEpoch !== writeEpoch.current) return;
      if (nativeKanban) {
        nativeBoardRef.current = null;
        setVerifiedNativeGateway(null);
      }
      if (isUnsupportedTaskGatewayError(error)) {
        setGatewayTasksSupported("unsupported");
        setGatewayTasksError(nativeKanban ? t("The native Hermes Kanban board is unavailable.") : null);
        return;
      }
      setGatewayTasksError(
        error instanceof Error
          ? error.message
          : t("Failed to load tasks from Hermes."),
      );
    } finally {
      setGatewayTasksLoading(false);
    }
  }, [applyGatewayTaskRecord, archiveMatchingInferredCards, client, gatewayUrl, nativeKanban, status]);

  useEffect(() => {
    void refreshCronJobs();
  }, [refreshCronJobs]);

  useEffect(() => {
    if (!loading) void refreshSharedTasks();
  }, [loading, refreshSharedTasks]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      void refreshSharedTasks();
    }, 4_000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [refreshSharedTasks]);

  useEffect(() => {
    if (!loading || status !== "connected") void refreshRemoteTasks();
  }, [loading, refreshRemoteTasks, status]);

  // Backend-managed boards (hermes kanban) change from outside this client —
  // workers claim tasks, the dispatcher completes them — so keep polling while
  // the gateway actually serves tasks.
  useEffect(() => {
    if (gatewayTasksSupported !== "supported" || status !== "connected") return;
    const intervalId = window.setInterval(() => {
      void refreshRemoteTasks();
    }, 12_000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [gatewayTasksSupported, refreshRemoteTasks, status]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const playbookCards = buildPlaybookCards(cronJobs, stateRef.current.cards);
    const standupCards = buildStandupSeedCards(standup, stateRef.current.cards);
    if (playbookCards.length === 0 && standupCards.length === 0) return;
    dispatch({
      type: "upsertMany",
      cards: [...playbookCards, ...standupCards],
    });
  }, [cronJobs, standup]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const nextCards = stateRef.current.cards.map((card) =>
      syncCardWithAgent(syncCardWithLinkedRun(card, runLog), agents),
    );
    const changed = nextCards.some(
      (card, index) => card !== stateRef.current.cards[index],
    );
    if (!changed) return;
    dispatch({
      type: "hydrate",
      preference: { ...stateRef.current, cards: sortTaskBoardCards(nextCards) },
    });
  }, [agents, runLog]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    for (const agent of agents) {
      const recoveredTask = deriveRecoveredAgentRequestCard(agent);
      if (!recoveredTask) continue;
      const requestKey = recoveredTask.sourceEventId ?? recoveredTask.id;
      if (recoveredAgentRequestKeyRef.current[agent.agentId] === requestKey) {
        continue;
      }
      recoveredAgentRequestKeyRef.current[agent.agentId] = requestKey;
      const hasPersistedMatch = stateRef.current.cards.some(
        (card) =>
          !card.isInferred &&
          !card.isArchived &&
          matchesExplicitCard(recoveredTask, card),
      );
      setTaskCaptureDebug((current) => ({
        lastStatus: hasPersistedMatch ? current.lastStatus : "detected",
        lastUpdatedAt: recoveredTask.updatedAt,
        lastTitle: recoveredTask.title,
        lastTaskId: recoveredTask.id,
        lastSessionKey: recoveredTask.externalThreadId,
        lastMessage: hasPersistedMatch
          ? t("Recovered request already exists on the board.")
          : t("Recovered latest user request from agent history/state."),
        detectedCount: hasPersistedMatch
          ? current.detectedCount
          : current.detectedCount + 1,
      }));
      if (hasPersistedMatch) continue;
      dispatch({ type: "upsert", card: recoveredTask });
      void persistLiveSessionTask(recoveredTask);
    }
  }, [agents, persistLiveSessionTask]);

  const selectCard = useCallback((cardId: string | null) => {
    dispatch({ type: "select", cardId });
  }, []);

  const createManualCard = useCallback(
    async (input?: Partial<TaskBoardCard>) => {
      const title = input?.title?.trim() || "New task";
      const description = input?.description ?? "";
      const taskStatus = input?.status ?? "inbox";
      if (nativeKanban) {
        if (nativeCreateBusyRef.current) return null;
        const target = nativeBoardRef.current;
        if (status !== "connected" || target?.gatewayUrl !== gatewayUrl ||
            !client.getLastHello()?.features?.methods?.includes("tasks.create")) {
          setGatewayTasksError(t("Connect to a Hermes backend with native Kanban before creating a task."));
          return null;
        }
        nativeCreateBusyRef.current = true;
        nativeRevisionRef.current += 1;
        setGatewayTasksError(null);
        try {
          const task = await createGatewayTask(client, { title, description, status: taskStatus,
            assignedAgentId: input?.assignedAgentId ?? null }, target.board);
          const card = applyGatewayTaskRecord(task);
          dispatch({ type: "select", cardId: card.id });
          return card;
        } catch (error) {
          setGatewayTasksError(error instanceof Error ? error.message : t("Unable to create the Hermes Kanban task."));
          return null;
        } finally {
          nativeRevisionRef.current += 1;
          nativeCreateBusyRef.current = false;
        }
      }
      if (loading || !projectReady) return null;
      const card = makeCard({
        id: `manual:${randomUUID()}`,
        title,
        project: activeProject,
        description,
        status: taskStatus,
        source: "hermes3d_manual",
        assignedAgentId: input?.assignedAgentId ?? null,
        playbookJobId: input?.playbookJobId ?? null,
        runId: input?.runId ?? null,
        channel: input?.channel ?? null,
        externalThreadId: input?.externalThreadId ?? null,
        notes: input?.notes ?? [],
        isInferred: false,
      });
      try {
        const saved = await upsertSharedTaskRecord({
          ...card,
          isInferred: false,
        });
        const nextCard = applySharedTaskRecord(saved);
        dispatch({ type: "select", cardId: nextCard.id });
        return nextCard;
      } catch (error) {
        setSharedTasksError(
          error instanceof Error
            ? error.message
            : t("Failed to create task in shared store."),
        );
        dispatch({ type: "upsert", card });
        dispatch({ type: "select", cardId: card.id });
        return card;
      }
    },
    [activeProject, applyGatewayTaskRecord, applySharedTaskRecord, client, gatewayUrl, loading, nativeKanban, projectReady, status],
  );

  const updateCard = useCallback(
    async (cardId: string, patch: Partial<TaskBoardCard>, textAction?: "draft" | "save") => {
      const existing = stateRef.current.cards.find((card) => card.id === cardId);
      if (!existing) return;
      const native = isKanbanManagedTaskId(cardId);
      const key = native ? `${gatewayUrl}\n${cardId}` : cardId;
      if (textAction === "draft") {
        const next = { ...textDraftRef.current.get(key) };
        for (const field of TASK_TEXT_FIELDS) {
          if (patch[field] !== undefined) next[field] = { value: patch[field] };
        }
        publishDraft(key, next);
        return;
      }
      const requestedText = textAction === "save" ? textDraftRef.current.get(key) : undefined;
      if (textAction === "save" && !requestedText) return;
      const setWriteError = native ? setGatewayTasksError : setSharedTasksError;
      await queueTaskWrite(key, async () => {
        const change: Partial<TaskBoardCard> = textAction === "save" ? {} : { ...patch };
        const currentText = textDraftRef.current.get(key);
        if (textAction === "save") {
          for (const field of TASK_TEXT_FIELDS) {
            const requested = requestedText?.[field];
            // Each keystroke has a distinct revision. A late save for one field
            // cannot pull a newer draft into an older request or acknowledge it.
            if (patch[field] !== undefined && requested && requested === currentText?.[field]) {
              change[field] = requested.value;
            }
          }
          if (Object.keys(change).length === 0) return;
        }
        if (change.title !== undefined && !change.title.trim()) {
          setWriteError(t("Task title is required. The draft is still available."));
          return;
        }
        try {
          if (existing.isInferred) {
            dispatch({ type: "update", cardId, patch: change });
          } else if (native) {
            if (status !== "connected" || nativeBoardRef.current?.gatewayUrl !== gatewayUrl ||
              !client.getLastHello()?.features?.methods?.includes("tasks.update")) {
              throw new Error(t("This Hermes connection cannot update native Kanban tasks."));
            }
            const nativePatch: GatewayTaskUpdateInput = {
              ...(change.title === undefined ? {} : { title: change.title }),
              ...(change.description === undefined ? {} : { description: change.description }),
              ...(change.status === undefined ? {} : { status: change.status }),
              ...(change.assignedAgentId === undefined ? {} : { assignedAgentId: change.assignedAgentId }),
              ...(change.isArchived === undefined ? {} : { archived: change.isArchived }),
            };
            if (Object.keys(nativePatch).length === 0) throw new Error(t("Hermes does not support editing these Kanban fields."));
            const updated = await updateGatewayTask(client, cardId, nativePatch);
            if (nativeBoardRef.current?.gatewayUrl !== gatewayUrl || updated?.id !== cardId) {
              throw new Error(t("Hermes did not confirm the requested Kanban update."));
            }
            applyGatewayTaskRecord(updated);
          } else {
            const updated = await patchSharedTaskRecord({ ...change, id: cardId, isInferred: false });
            if (updated?.id !== cardId) throw new Error(t("The task store did not confirm the requested update."));
            applySharedTaskRecord(updated);
          }
          const remaining = { ...textDraftRef.current.get(key) };
          for (const field of TASK_TEXT_FIELDS) {
            if (change[field] !== undefined && remaining[field] === requestedText?.[field]) delete remaining[field];
          }
          if (requestedText) publishDraft(key, remaining);
          setWriteError(null);
        } catch (error) {
          setWriteError(error instanceof Error ? error.message : t("Unable to save task changes."));
        }
      });
    },
    [applyGatewayTaskRecord, applySharedTaskRecord, client, gatewayUrl, publishDraft, queueTaskWrite, status],
  );

  const moveCard = useCallback(
    (cardId: string, nextStatus: TaskBoardStatus) => updateCard(cardId, { status: nextStatus }),
    [updateCard],
  );

  const removeCard = useCallback(
    async (cardId: string) => {
      const existing = stateRef.current.cards.find((card) => card.id === cardId);
      if (!existing) return;
      const native = isKanbanManagedTaskId(cardId);
      const key = native ? `${gatewayUrl}\n${cardId}` : cardId;
      await queueTaskWrite(key, async () => {
        if (existing.isInferred) {
          dispatch({ type: "update", cardId, patch: { isArchived: true, updatedAt: new Date().toISOString() } });
        } else if (native) {
          if (status !== "connected" || nativeBoardRef.current?.gatewayUrl !== gatewayUrl ||
            !client.getLastHello()?.features?.methods?.includes("tasks.delete")) {
            setGatewayTasksError(t("This Hermes connection cannot delete native Kanban tasks."));
            return;
          }
          try {
            const result = await deleteGatewayTask(client, cardId);
            if (result?.ok !== true || result.removed !== true || nativeBoardRef.current?.gatewayUrl !== gatewayUrl) {
              throw new Error(t("Hermes did not confirm the task deletion."));
            }
            dispatch({ type: "remove", cardId });
            setGatewayTasksError(null);
          } catch (error) {
            setGatewayTasksError(error instanceof Error ? error.message : t("Unable to delete the Hermes Kanban task."));
            return;
          }
        } else {
          try {
            applySharedTaskRecord(await archiveSharedTaskRecord(cardId));
            setSharedTasksError(null);
          } catch (error) {
            setSharedTasksError(error instanceof Error ? error.message : t("Failed to archive task in shared store."));
            return;
          }
        }
        publishDraft(key, {});
      });
    },
    [applySharedTaskRecord, client, gatewayUrl, publishDraft, queueTaskWrite, status],
  );

  const lastDedupeSnapshotRef = useRef<string | null>(null);
  useEffect(() => {
    if (!hydratedRef.current) return;
    // Patch Hermes Phase 2: snapshot guard prevents re-entering the dedupe
    // loop when state.cards is replaced by a structurally-identical array
    // (upstream dispatch churn). Without this, the effect dispatches
    // `upsert` to mark duplicates archived → state.cards new ref →
    // effect re-runs → "Maximum update depth exceeded" in dev mode.
    const snapshot = JSON.stringify(
      stateRef.current.cards
        .filter(isInferredGatewayDuplicateCandidate)
        .map((card) => ({
          id: card.id,
          title: card.title,
          assignedAgentId: card.assignedAgentId ?? null,
          externalThreadId: card.externalThreadId ?? null,
        })),
    );
    if (lastDedupeSnapshotRef.current === snapshot) return;
    lastDedupeSnapshotRef.current = snapshot;
    const grouped = new Map<string, TaskBoardCard[]>();
    for (const card of stateRef.current.cards) {
      if (!isInferredGatewayDuplicateCandidate(card)) continue;
      const titleKey = normalizeTaskRequestText(card.title).toLowerCase();
      if (!titleKey) continue;
      const groupKey = `${card.assignedAgentId ?? "-"}:${card.externalThreadId ?? "-"}:${titleKey}`;
      const cards = grouped.get(groupKey);
      if (cards) {
        cards.push(card);
      } else {
        grouped.set(groupKey, [card]);
      }
    }
    for (const cards of grouped.values()) {
      if (cards.length <= 1) continue;
      const sorted = [...cards].sort(compareDuplicatePriority);
      const keeper = sorted[0];
      for (const duplicate of sorted.slice(1)) {
        if (duplicate.id === keeper.id) continue;
        void updateCard(duplicate.id, {
          isArchived: true,
          updatedAt: new Date().toISOString(),
        });
      }
    }
  }, [state.cards, updateCard]);

  const ingestGatewayEvent = useCallback(
    (event: EventFrame) => {
      const explicit = parseExplicitTaskEvent(event);
      if (explicit) {
        setGatewayTasksSupported("supported");
        if (explicit.kind === "task_deleted") {
          dispatch({ type: "remove", cardId: explicit.taskId });
          return;
        }
        const existing =
          stateRef.current.cards.find((card) => card.id === explicit.taskId) ??
          null;
        const nextCard = buildCardFromExplicitEvent(explicit, existing);
        dispatch({
          type: "upsert",
          card: nextCard,
        });
        archiveMatchingInferredCards(nextCard);
        return;
      }

      const liveSessionTask = deriveLiveSessionTaskCard(event, agents);
      if (liveSessionTask) {
        setTaskCaptureDebug((current) => ({
          lastStatus: "detected",
          lastUpdatedAt: liveSessionTask.updatedAt,
          lastTitle: liveSessionTask.title,
          lastTaskId: liveSessionTask.id,
          lastSessionKey: liveSessionTask.externalThreadId,
          lastMessage:
            t("Inbound user request detected and queued for persistence."),
          detectedCount: current.detectedCount + 1,
        }));
        const hasPersistedMatch = stateRef.current.cards.some(
          (card) =>
            !card.isInferred &&
            !card.isArchived &&
            matchesExplicitCard(liveSessionTask, card),
        );
        if (!hasPersistedMatch) {
          dispatch({ type: "upsert", card: liveSessionTask });
        }
        void persistLiveSessionTask(liveSessionTask);
        return;
      }

      if (event.event === "agent") {
        const effect = planAgentLifecycleCardEffect({
          event,
          agents,
          cards: stateRef.current.cards,
        });
        if (!effect) return;
        if (effect.kind === "create_inferred") {
          dispatch({ type: "upsert", card: effect.card });
          void persistLiveSessionTask(effect.card);
          return;
        }
        void updateCard(effect.cardId, effect.patch);
      }
    },
    [agents, archiveMatchingInferredCards, persistLiveSessionTask, updateCard],
  );

  const projectScope = projectReady ? activeProject : undefined;
  const visibleCards = useMemo(() => loading ? [] : state.cards.filter((card) =>
    !card.isArchived && isTaskVisibleForProject(card, projectScope)), [loading, projectScope, state.cards]);
  const selected = state.selectedCardId
    ? (visibleCards.find((card) => card.id === state.selectedCardId) ?? null)
    : null;
  const draftKey = selected && isKanbanManagedTaskId(selected.id) ? `${gatewayUrl}\n${selected.id}` : selected?.id;
  const selectedText = draftKey ? textDrafts.get(draftKey) : undefined;
  const selectedCard = selected && selectedText ? {
    ...selected,
    title: selectedText.title?.value ?? selected.title,
    description: selectedText.description?.value ?? selected.description,
  } : selected;

  const cardsByStatus = useMemo(() => {
    const grouped = {
      inbox: [] as TaskBoardCard[],
      scheduled: [] as TaskBoardCard[],
      working: [] as TaskBoardCard[],
      needs_attention: [] as TaskBoardCard[],
      done: [] as TaskBoardCard[],
    };
    for (const card of visibleCards) {
      grouped[card.status].push(card);
    }
    return grouped;
  }, [visibleCards]);

  const activeRuns = useMemo(() => buildActiveRunOptions(runLog), [runLog]);

  const visibleCardCount = useMemo(
    () =>
      Object.values(cardsByStatus).reduce(
        (total, cards) => total + cards.length,
        0,
      ),
    [cardsByStatus],
  );

  const taskCaptureDebugInfo = useMemo(
    () => ({
      ...taskCaptureDebug,
      visibleCardCount,
      totalCardCount: state.cards.length,
      sharedTasksSupported,
      sharedTasksLoading,
      sharedTasksError,
    }),
    [
      sharedTasksError,
      sharedTasksLoading,
      sharedTasksSupported,
      state.cards.length,
      taskCaptureDebug,
      visibleCardCount,
    ],
  );

  const nativeMethods = status === "connected" && verifiedNativeGateway === gatewayUrl
    ? client.getLastHello()?.features?.methods ?? []
    : [];
  const loadNativeTaskDetail = useCallback((id: string) => {
    const target = nativeBoardRef.current;
    if (target?.gatewayUrl !== gatewayUrl || !id.startsWith(`${KANBAN_TASK_ID_PREFIX}${target.board}:`)) {
      return Promise.reject(new Error(t("The task is outside the current Hermes Kanban board.")));
    }
    return getGatewayKanbanTaskDetail(client, id);
  }, [client, gatewayUrl]);
  const writeCapabilities = {
    create: nativeKanban ? nativeMethods.includes("tasks.create") : !loading && projectReady && sharedTasksSupported,
    updateNative: nativeMethods.includes("tasks.update"),
    deleteNative: nativeMethods.includes("tasks.delete"),
  };

  return {
    state,
    loading,
    sharedTasksLoading,
    sharedTasksError,
    gatewayTasksLoading,
    gatewayTasksError,
    gatewayTasksSupported,
    cronJobs,
    cronLoading,
    cronError,
    cardsByStatus,
    visibleCards,
    selectedCard,
    loadNativeTaskDetail: nativeMethods.includes("tasks.detail") ? loadNativeTaskDetail : undefined,
    writeCapabilities,
    activeRuns,
    taskCaptureDebug: taskCaptureDebugInfo,
    createManualCard,
    updateCard,
    moveCard,
    removeCard,
    selectCard,
    refreshCronJobs,
    refreshSharedTasks,
    refreshRemoteTasks,
    ingestGatewayEvent,
  };
};
