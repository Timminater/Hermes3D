import type { AgentState } from "./store";
import { buildTranscriptEntriesFromLines, type TranscriptEntry, type TranscriptTerminalNotice } from "./transcript";
import {
  extractText,
  extractThinking,
  extractToolLines,
  formatMetaMarkdown,
  formatThinkingMarkdown,
  isHeartbeatPrompt,
  isMetaMarkdown,
  isToolMarkdown,
  isTraceMarkdown,
  isUiMetadataPrefix,
  stripUiMetadata,
} from "@/lib/text/message-extract";
import { normalizeAssistantDisplayText } from "@/lib/text/assistantText";

type LifecyclePhase = "start" | "end" | "error";

type LifecyclePatchInput = {
  phase: LifecyclePhase;
  incomingRunId: string;
  currentRunId: string | null;
  lastActivityAt: number;
};

type LifecycleTransitionStart = {
  kind: "start";
  patch: Partial<AgentState>;
  clearRunTracking: false;
};

type LifecycleTransitionTerminal = {
  kind: "terminal";
  patch: Partial<AgentState>;
  clearRunTracking: true;
};

type LifecycleTransitionIgnore = {
  kind: "ignore";
};

export type LifecycleTransition =
  | LifecycleTransitionStart
  | LifecycleTransitionTerminal
  | LifecycleTransitionIgnore;

type ShouldPublishAssistantStreamInput = {
  nextText: string;
  rawText: string;
  hasChatEvents: boolean;
  currentStreamText: string | null;
};

type AssistantCompletionTimestampInput = {
  role: unknown;
  state: ChatEventPayload["state"];
  message: unknown;
  now?: number;
};

type DedupeRunLinesResult = {
  appended: string[];
  nextSeen: Set<string>;
};

export type ChatEventPayload = {
  runId: string;
  sessionKey: string;
  state: "delta" | "final" | "aborted" | "error";
  seq?: number;
  stopReason?: string;
  source?: string;
  message?: unknown;
  errorMessage?: string;
  outputTokens?: number;
};

export type AgentEventPayload = {
  runId: string;
  seq?: number;
  stream?: string;
  data?: Record<string, unknown>;
  sessionKey?: string;
};

export type SummarySnapshotAgent = {
  agentId: string;
  sessionKey: string;
  status?: AgentState["status"];
};

export type SummarySessionStatusEntry = {
  key: string;
  updatedAt: number | null;
};

export type SummaryStatusSnapshot = {
  sessions?: {
    recent?: SummarySessionStatusEntry[];
    byAgent?: Array<{ agentId: string; recent: SummarySessionStatusEntry[] }>;
  };
};

export type SummaryPreviewItem = {
  role: "user" | "assistant" | "tool" | "system" | "other";
  text: string;
  timestamp?: number | string;
};

export type SummaryPreviewEntry = {
  key: string;
  status: "ok" | "empty" | "missing" | "error";
  items: SummaryPreviewItem[];
};

export type SummaryPreviewSnapshot = {
  ts: number;
  previews: SummaryPreviewEntry[];
};

export type SummarySnapshotPatch = {
  agentId: string;
  patch: Partial<AgentState>;
};

export type ChatHistoryMessage = Record<string, unknown>;

export type HistoryLinesResult = {
  lines: string[];
  terminalNotices: ReadonlyMap<number, TranscriptTerminalNotice>;
  lastAssistant: string | null;
  lastAssistantAt: number | null;
  lastRole: string | null;
  lastUser: string | null;
  lastUserAt: number | null;
};

export type HistorySyncPatchInput = {
  messages: ChatHistoryMessage[];
  currentLines: string[];
  currentTranscript?: { sessionKey: string; entries?: TranscriptEntry[] };
  loadedAt: number;
  status: AgentState["status"];
  runId: string | null;
};

export type GatewayEventKind =
  | "summary-refresh"
  | "runtime-chat"
  | "runtime-agent"
  | "ignore";

const REASONING_STREAM_NAME_HINTS = ["reason", "think", "analysis", "trace"];

export const classifyGatewayEventKind = (event: string): GatewayEventKind => {
  if (event === "presence" || event === "heartbeat") return "summary-refresh";
  if (event === "chat") return "runtime-chat";
  if (event === "agent") return "runtime-agent";
  return "ignore";
};

export const isReasoningRuntimeAgentStream = (stream: string): boolean => {
  const normalized = stream.trim().toLowerCase();
  if (!normalized) return false;
  if (normalized === "assistant" || normalized === "tool" || normalized === "lifecycle") {
    return false;
  }
  return REASONING_STREAM_NAME_HINTS.some((hint) => normalized.includes(hint));
};

export const mergeRuntimeStream = (current: string, incoming: string): string => {
  if (!incoming) return current;
  if (!current) return incoming;
  if (incoming.startsWith(current)) return incoming;
  if (current.startsWith(incoming)) return current;
  if (current.endsWith(incoming)) return current;
  if (incoming.endsWith(current)) return incoming;
  return `${current}${incoming}`;
};

export const dedupeRunLines = (seen: Set<string>, lines: string[]): DedupeRunLinesResult => {
  const nextSeen = new Set(seen);
  const appended: string[] = [];
  for (const line of lines) {
    if (!line || nextSeen.has(line)) continue;
    nextSeen.add(line);
    appended.push(line);
  }
  return { appended, nextSeen };
};

const toTimestampMs = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
};

const extractMessageTimestamp = (message: unknown): number | null => {
  if (!message || typeof message !== "object") return null;
  const record = message as Record<string, unknown>;
  return (
    toTimestampMs(record.timestamp) ?? toTimestampMs(record.createdAt) ?? toTimestampMs(record.at)
  );
};

export const resolveAssistantCompletionTimestamp = ({
  role,
  state,
  message,
  now = Date.now(),
}: AssistantCompletionTimestampInput): number | null => {
  if (role !== "assistant" || state !== "final") return null;
  return extractMessageTimestamp(message) ?? now;
};

export const buildHistoryLines = (messages: ChatHistoryMessage[]): HistoryLinesResult => {
  const lines: string[] = [];
  const terminalNotices = new Map<number, TranscriptTerminalNotice>();
  let lastAssistant: string | null = null;
  let lastAssistantAt: number | null = null;
  let lastRole: string | null = null;
  let lastUser: string | null = null;
  let lastUserAt: number | null = null;
  const resolveAssistantTerminalLine = (message: ChatHistoryMessage): HistoryLine | null => {
    const stopReason =
      typeof message.stopReason === "string" ? message.stopReason.trim().toLowerCase() : "";
    if (stopReason === "aborted") return { text: "Run aborted.", terminalNotice: "aborted" };
    const errorMessage =
      typeof message.errorMessage === "string" ? message.errorMessage.trim() : "";
    if (errorMessage) return { text: `Error: ${errorMessage}`, terminalNotice: "error" };
    return stopReason === "error" ? { text: "Run error.", terminalNotice: "error" } : null;
  };
  const isRestartSentinelMessage = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    return /^(?:System:\s*\[[^\]]+\]\s*)?GatewayRestart:\s*\{/.test(trimmed);
  };
  for (const message of messages) {
    const role = typeof message.role === "string" ? message.role : "other";
    const extracted = extractText(message);
    const baseText = stripUiMetadata(extracted?.trim() ?? "");
    const text = role === "assistant" ? normalizeAssistantDisplayText(baseText) : baseText;
    const thinking =
      role === "assistant" ? formatThinkingMarkdown(extractThinking(message) ?? "") : "";
    const toolLines = extractToolLines(message);
    if (role === "system") {
      if (toolLines.length > 0) {
        lines.push(...toolLines);
      }
      continue;
    }
    if (role === "user") {
      if (text && isHeartbeatPrompt(text)) continue;
      if (text && isRestartSentinelMessage(text)) continue;
      if (text) {
        const at = extractMessageTimestamp(message);
        if (typeof at === "number") {
          lines.push(formatMetaMarkdown({ role: "user", timestamp: at }));
        }
        lines.push(`> ${text}`);
        lastUser = text;
        if (typeof at === "number") {
          lastUserAt = at;
        }
      }
      lastRole = "user";
    } else if (role === "assistant") {
      const terminalLine =
        !text && !thinking && toolLines.length === 0 ? resolveAssistantTerminalLine(message) : null;
      if (!text && !thinking && toolLines.length === 0 && !terminalLine) {
        continue;
      }
      const at = extractMessageTimestamp(message);
      if (typeof at === "number") {
        lastAssistantAt = at;
      }
      if (typeof at === "number") {
        lines.push(formatMetaMarkdown({ role: "assistant", timestamp: at }));
      }
      if (thinking) {
        lines.push(thinking);
      }
      if (toolLines.length > 0) {
        lines.push(...toolLines);
      }
      if (text) {
        lines.push(text);
        lastAssistant = text;
      }
      if (terminalLine) {
        if (terminalLine.terminalNotice) terminalNotices.set(lines.length, terminalLine.terminalNotice);
        lines.push(terminalLine.text);
        lastAssistant = terminalLine.text;
      }
      lastRole = "assistant";
    } else if (toolLines.length > 0) {
      lines.push(...toolLines);
    } else if (text) {
      lines.push(text);
    }
  }
  return { lines, terminalNotices, lastAssistant, lastAssistantAt, lastRole, lastUser, lastUserAt };
};

const HISTORY_RUNNING_RECOVERY_WINDOW_MS = 2 * 60 * 60 * 1000;

export const resolveHistoryRunStatePatch = (params: {
  status: AgentState["status"];
  runId: string | null;
  lastRole: string | null;
  lastUserAt: number | null;
  loadedAt: number;
}): Partial<AgentState> | null => {
  const activeRunId = params.runId?.trim() ?? "";
  if (activeRunId) return null;

  if (params.status === "running" && params.lastRole === "assistant") {
    return {
      status: "idle",
      runId: null,
      runStartedAt: null,
      streamText: null,
      thinkingTrace: null,
    };
  }

  if (params.status === "running" || params.lastRole !== "user") {
    return null;
  }

  const lastUserAt = params.lastUserAt;
  if (typeof lastUserAt !== "number" || !Number.isFinite(lastUserAt)) {
    return null;
  }
  if (params.loadedAt < lastUserAt) {
    return null;
  }
  const ageMs = params.loadedAt - lastUserAt;
  if (ageMs > HISTORY_RUNNING_RECOVERY_WINDOW_MS) {
    return null;
  }

  return {
    status: "running",
    runId: null,
    runStartedAt: lastUserAt,
    streamText: null,
    thinkingTrace: null,
  };
};

type HistoryLine = { text: string; terminalNotice?: TranscriptTerminalNotice };

const mergeHistoryLines = (historyLines: HistoryLine[], currentLines: HistoryLine[]): HistoryLine[] => {
  const normalizeUserLine = (line: string): string | null => {
    const trimmed = line.trim();
    if (!trimmed.startsWith(">")) return null;
    const text = trimmed.replace(/^>\s?/, "");
    const normalized = text.replace(/\s+/g, " ").trim();
    return normalized || null;
  };

  const isPlainAssistantLine = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith(">")) return false;
    if (isMetaMarkdown(trimmed)) return false;
    if (isTraceMarkdown(trimmed)) return false;
    if (isToolMarkdown(trimmed)) return false;
    return true;
  };

  const lineKey = ({ text, terminalNotice }: HistoryLine) => JSON.stringify([text, terminalNotice]);

  const countLines = (lines: HistoryLine[]) => {
    const counts = new Map<string, number>();
    for (const line of lines) {
      const key = lineKey(line);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  };

  if (currentLines.length === 0) return historyLines;
  if (historyLines.length === 0) return historyLines;
  const historyCounts = countLines(historyLines);
  const currentCounts = countLines(currentLines);
  const merged = [...historyLines];
  let cursor = 0;
  for (const line of currentLines) {
    let foundIndex = -1;
    for (let i = cursor; i < merged.length; i += 1) {
      if (merged[i].text === line.text && merged[i].terminalNotice === line.terminalNotice) {
        foundIndex = i;
        break;
      }
    }
    if (foundIndex !== -1) {
      cursor = foundIndex + 1;
      continue;
    }
    const normalizedUserLine = normalizeUserLine(line.text);
    if (normalizedUserLine) {
      for (let i = cursor; i < merged.length; i += 1) {
        const normalizedMergedLine = normalizeUserLine(merged[i].text);
        if (!normalizedMergedLine) continue;
        if (normalizedMergedLine !== normalizedUserLine) continue;
        foundIndex = i;
        break;
      }
      if (foundIndex !== -1) {
        cursor = foundIndex + 1;
        continue;
      }
    }
    merged.splice(cursor, 0, line);
    cursor += 1;
  }
  const assistantLineCount = new Map<string, number>();
  const bounded: HistoryLine[] = [];
  for (const line of merged) {
    if (!isPlainAssistantLine(line.text)) {
      bounded.push(line);
      continue;
    }
    const key = lineKey(line);
    const nextCount = (assistantLineCount.get(key) ?? 0) + 1;
    const historyCount = historyCounts.get(key) ?? 0;
    const currentCount = currentCounts.get(key) ?? 0;
    const hasOverlap = historyCount > 0 && currentCount > 0;
    if (hasOverlap && nextCount > historyCount) {
      continue;
    }
    assistantLineCount.set(key, nextCount);
    bounded.push(line);
  }
  return bounded;
};

export const mergeHistoryWithPending = (history: string[], current: string[]): string[] =>
  mergeHistoryLines(history.map((text) => ({ text })), current.map((text) => ({ text }))).map(({ text }) => text);

export const buildHistorySyncPatch = ({
  messages,
  currentLines,
  currentTranscript,
  loadedAt,
  status,
  runId,
}: HistorySyncPatchInput): Partial<AgentState> => {
  const { lines, terminalNotices, lastAssistant, lastAssistantAt, lastRole, lastUser, lastUserAt } =
    buildHistoryLines(messages);
  const runStatePatch = resolveHistoryRunStatePatch({
    status,
    runId,
    lastRole,
    lastUserAt,
    loadedAt,
  });
  if (lines.length === 0) return { historyLoadedAt: loadedAt };
  const currentEntries = currentTranscript?.entries;
  const current = currentLines.map((text, index) => {
    const entry = currentEntries?.length === currentLines.length ? currentEntries[index] : undefined;
    return { text, terminalNotice: entry?.text === text ? entry.terminalNotice : undefined };
  });
  const merged = mergeHistoryLines(lines.map((text, index) => ({ text, terminalNotice: terminalNotices.get(index) })), current);
  const isSame =
    merged.length === current.length &&
    merged.every((line, index) => line.text === current[index].text && line.terminalNotice === current[index].terminalNotice);
  if (isSame) {
    const patch: Partial<AgentState> = {
      historyLoadedAt: loadedAt,
      ...(runStatePatch ?? {}),
    };
    if (typeof lastAssistantAt === "number") {
      patch.lastAssistantMessageAt = lastAssistantAt;
    }
    return patch;
  }
  const mergedLines = merged.map(({ text }) => text);
  const patch: Partial<AgentState> = {
    outputLines: mergedLines,
    lastResult: lastAssistant ?? null,
    ...(lastAssistant ? { latestPreview: lastAssistant } : {}),
    ...(typeof lastAssistantAt === "number" ? { lastAssistantMessageAt: lastAssistantAt } : {}),
    ...(lastUser ? { lastUserMessage: lastUser } : {}),
    historyLoadedAt: loadedAt,
    ...(runStatePatch ?? {}),
  };
  if (currentTranscript && merged.some((line) => line.terminalNotice)) {
    const mergedNotices = new Map<number, TranscriptTerminalNotice>();
    merged.forEach(({ terminalNotice }, index) => {
      if (terminalNotice) mergedNotices.set(index, terminalNotice);
    });
    patch.transcriptEntries = buildTranscriptEntriesFromLines({
      lines: mergedLines,
      sessionKey: currentTranscript.sessionKey,
      source: "legacy",
      confirmed: true,
      terminalNotices: mergedNotices,
    });
  }
  return patch;
};

export const buildSummarySnapshotPatches = ({
  agents,
  statusSummary,
  previewResult,
}: {
  agents: SummarySnapshotAgent[];
  statusSummary: SummaryStatusSnapshot;
  previewResult: SummaryPreviewSnapshot;
}): SummarySnapshotPatch[] => {
  const previewMap = new Map<string, SummaryPreviewEntry>();
  for (const entry of previewResult.previews ?? []) {
    previewMap.set(entry.key, entry);
  }
  const activityByKey = new Map<string, number>();
  const addActivity = (entries?: SummarySessionStatusEntry[]) => {
    if (!entries) return;
    for (const entry of entries) {
      if (!entry?.key || typeof entry.updatedAt !== "number") continue;
      activityByKey.set(entry.key, entry.updatedAt);
    }
  };
  addActivity(statusSummary.sessions?.recent);
  for (const group of statusSummary.sessions?.byAgent ?? []) {
    addActivity(group.recent);
  }
  const patches: SummarySnapshotPatch[] = [];
  for (const agent of agents) {
    const patch: Partial<AgentState> = {};
    const activity = activityByKey.get(agent.sessionKey);
    if (typeof activity === "number") {
      patch.lastActivityAt = activity;
    }
    const preview = previewMap.get(agent.sessionKey);
    if (preview?.items?.length) {
      const latestItem = preview.items[preview.items.length - 1];
      if (latestItem?.role === "assistant" && agent.status !== "running") {
        const previewTs = toTimestampMs(latestItem.timestamp);
        if (typeof previewTs === "number") {
          patch.lastAssistantMessageAt = previewTs;
        } else if (typeof activity === "number") {
          patch.lastAssistantMessageAt = activity;
        }
      }
      const lastAssistant = [...preview.items]
        .reverse()
        .find((item) => item.role === "assistant");
      const lastUser = [...preview.items].reverse().find((item) => item.role === "user");
      if (lastAssistant?.text) {
        patch.latestPreview = stripUiMetadata(lastAssistant.text);
      }
      if (lastUser?.text) {
        patch.lastUserMessage = stripUiMetadata(lastUser.text);
      }
    }
    if (Object.keys(patch).length > 0) {
      patches.push({ agentId: agent.agentId, patch });
    }
  }
  return patches;
};

export const resolveLifecyclePatch = (input: LifecyclePatchInput): LifecycleTransition => {
  const { phase, incomingRunId, currentRunId, lastActivityAt } = input;
  if (phase === "start") {
    return {
      kind: "start",
      clearRunTracking: false,
      patch: {
        status: "running",
        runId: incomingRunId,
        runStartedAt: lastActivityAt,
        sessionCreated: true,
        lastActivityAt,
      },
    };
  }
  if (currentRunId && currentRunId !== incomingRunId) {
    return { kind: "ignore" };
  }
  if (phase === "error") {
    return {
      kind: "terminal",
      clearRunTracking: true,
      patch: {
        status: "error",
        runId: null,
        runStartedAt: null,
        streamText: null,
        thinkingTrace: null,
        lastActivityAt,
      },
    };
  }
  return {
    kind: "terminal",
    clearRunTracking: true,
    patch: {
      status: "idle",
      runId: null,
      runStartedAt: null,
      streamText: null,
      thinkingTrace: null,
      lastActivityAt,
    },
  };
};

export const shouldPublishAssistantStream = ({
  nextText,
  rawText,
  hasChatEvents,
  currentStreamText,
}: ShouldPublishAssistantStreamInput): boolean => {
  const next = nextText.trim();
  if (!next) return false;
  if (!hasChatEvents) return true;
  if (rawText.trim()) return true;
  const current = currentStreamText?.trim() ?? "";
  if (!current) return true;
  if (next.length <= current.length) return false;
  return next.startsWith(current);
};

export const getChatSummaryPatch = (
  payload: ChatEventPayload,
  now: number = Date.now()
): Partial<AgentState> | null => {
  const message = payload.message;
  const role =
    message && typeof message === "object"
      ? (message as Record<string, unknown>).role
      : null;
  const rawText = extractText(message);
  if (typeof rawText === "string" && isUiMetadataPrefix(rawText.trim())) {
    return { lastActivityAt: now };
  }
  const cleaned = typeof rawText === "string" ? stripUiMetadata(rawText) : null;
  const patch: Partial<AgentState> = { lastActivityAt: now };
  if (role === "user") {
    if (cleaned) {
      patch.lastUserMessage = cleaned;
    }
    return patch;
  }
  if (role === "assistant") {
    if (cleaned) {
      patch.latestPreview = cleaned;
    }
    return patch;
  }
  if (payload.state === "error" && payload.errorMessage) {
    patch.latestPreview = payload.errorMessage;
  }
  return patch;
};

export const getAgentSummaryPatch = (
  payload: AgentEventPayload,
  now: number = Date.now()
): Partial<AgentState> | null => {
  if (payload.stream !== "lifecycle") return null;
  const phase = typeof payload.data?.phase === "string" ? payload.data.phase : "";
  if (!phase) return null;
  const patch: Partial<AgentState> = { lastActivityAt: now };
  if (phase === "start") {
    patch.status = "running";
    return patch;
  }
  if (phase === "end") {
    patch.status = "idle";
    return patch;
  }
  if (phase === "error") {
    patch.status = "error";
    return patch;
  }
  return patch;
};
