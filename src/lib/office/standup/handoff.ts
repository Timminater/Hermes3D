import { t } from "@/i18n";
import { DEFAULT_STANDUP_TASK } from "@/lib/office/standup/presentation";
import type { StandupMeeting } from "@/lib/office/standup/types";

export type StandupActionSource = {
  id: string;
  profileId: string;
  profileName: string;
  label: string;
  evidence: string;
  generatedEvidence?: true;
};

export const formatStandupActionEvidence = (source: StandupActionSource) =>
  source.generatedEvidence ? t(source.evidence) : source.evidence;

export type StandupHandoff = {
  meetingId: string;
  sourceId: string;
  board: string;
  backendScope: string;
  profileId: string;
  title: string;
  description: string;
  idempotencyKey: string;
  taskId: string | null;
};

export const MAX_STANDUP_ACTION_TITLE = 200;
export const isNativeBoard = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);

export function isStandupNativeTaskId(value: unknown, board: string): value is string {
  if (typeof value !== "string") return false;
  const [prefix, taskBoard, id, extra] = value.split(":");
  return prefix === "kanban" && taskBoard === board && extra === undefined &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(id ?? "");
}

export function getStandupActionSources(meeting: StandupMeeting): StandupActionSource[] {
  if (meeting.phase !== "complete" || !meeting.completedAt) return [];
  return meeting.cards.flatMap((card) => {
    if (!meeting.participantOrder.includes(card.agentId) || !card.agentId.trim()) return [];
    const sources: StandupActionSource[] = [];
    const add = (kind: string, label: string, text: string, generatedEvidence: boolean) => {
      const evidence = text.trim();
      if (evidence) sources.push({
        id: `${card.agentId}:${kind}`,
        profileId: card.agentId,
        profileName: card.agentName,
        label,
        evidence,
        ...(generatedEvidence ? { generatedEvidence: true } : {}),
      });
    };
    const hasCurrentWork = card.generatedCopy
      ? card.generatedCopy.currentTask !== "reviewing-work"
      : card.currentTask !== DEFAULT_STANDUP_TASK;
    if (hasCurrentWork) {
      add("work", "Current work", card.currentTask, card.generatedCopy?.currentTask === "untitled-issue");
    }
    card.blockers.forEach((blocker, index) => add(`blocker-${index + 1}`, `Blocker ${index + 1}`,
      blocker, index === 0 && card.generatedCopy?.githubBlocker === true));
    return sources;
  });
}
