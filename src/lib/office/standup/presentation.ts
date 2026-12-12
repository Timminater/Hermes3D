import { getLocale, t } from "@/i18n";
import type { StandupSummaryCard } from "@/lib/office/standup/types";

export const DEFAULT_STANDUP_TASK = "Reviewing current work.";
export const DEFAULT_JIRA_TITLE = "Untitled issue";
export const GITHUB_CHECKS_BLOCKER = "GitHub checks are failing.";

export const formatStandupCurrentTask = (card: StandupSummaryCard) =>
  card.generatedCopy?.currentTask ? t(card.currentTask) : card.currentTask;

export const formatStandupBlocker = (card: StandupSummaryCard, index: number) =>
  card.generatedCopy?.githubBlocker && index === 0 ? t(GITHUB_CHECKS_BLOCKER) : card.blockers[index];

export function buildStandupSpeech(
  agentName: string,
  currentTask: string,
  blockers: string[],
  appendBlocker: (headline: string, blocker: string) => string =
    (headline, blocker) => `${headline}. Blocked by ${blocker}.`,
) {
  const headline = `${agentName}: ${currentTask}`.trim();
  if (headline.length <= 110 && blockers.length === 0) return headline;
  if (blockers.length > 0) {
    const combined = appendBlocker(headline, blockers[0]).trim();
    if (combined.length <= 120) return combined;
  }
  return `${headline.slice(0, 117).trimEnd()}...`;
}

export function formatStandupSpeech(card: StandupSummaryCard) {
  if (getLocale() !== "nl" || !card.generatedCopy) return card.speech;
  return buildStandupSpeech(card.agentName, formatStandupCurrentTask(card), card.blockers,
    (headline, blocker) => {
      const end = /[.!?]$/.test(headline) ? "" : ".";
      const detail = card.generatedCopy?.githubBlocker ? t(GITHUB_CHECKS_BLOCKER) : t("Blocked by {blocker}.", { blocker });
      return `${headline}${end} ${detail}`;
    });
}
