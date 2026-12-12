"use client";

import { formatLocale, plural, t } from "@/i18n";
export const GITHUB_RECORDING_PRIVACY_MASK_ACTIVE = false;

export const maskGitHubRecordingText = (
  value: string | null | undefined,
): string => {
  return value ?? "";
};

export const formatRelativeTime = (value: string | null): string => {
  if (!value) return t("Unknown update");
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  const deltaMinutes = Math.max(0, Math.round((Date.now() - timestamp) / 60_000));
  if (deltaMinutes < 1) return t("Updated just now");
  if (deltaMinutes < 60) return t("Updated {count}m ago", { count: formatGitHubCount(deltaMinutes) });
  const deltaHours = Math.round(deltaMinutes / 60);
  if (deltaHours < 24) return t("Updated {count}h ago", { count: formatGitHubCount(deltaHours) });
  const deltaDays = Math.round(deltaHours / 24);
  return t("Updated {count}d ago", { count: formatGitHubCount(deltaDays) });
};

const GITHUB_STATE_LABELS: Record<string, string> = {
  ACTION_REQUIRED: "Action required",
  ADDED: "Added",
  APPROVED: "Approved",
  CANCELLED: "Cancelled",
  CANCELED: "Cancelled",
  CHANGES_REQUESTED: "Changes requested",
  COMPLETED: "Completed",
  COMMENTED: "Commented",
  CONFLICTING: "Conflicting",
  COPIED: "Copied",
  DISMISSED: "Dismissed",
  ERROR: "Error",
  EXPECTED: "Expected",
  FAILURE: "Failed",
  IN_PROGRESS: "In progress",
  MERGEABLE: "Mergeable",
  MODIFIED: "Modified",
  NEUTRAL: "Neutral",
  PENDING: "Pending",
  QUEUED: "Queued",
  REMOVED: "Removed",
  RENAMED: "Renamed",
  REVIEW_REQUIRED: "Review required",
  SKIPPED: "Skipped",
  STALE: "Stale",
  STARTUP_FAILURE: "Startup failure",
  SUCCESS: "Succeeded",
  TIMED_OUT: "Timed out",
  UNCHANGED: "Unchanged",
  UNKNOWN: "Unknown",
  WAITING: "Waiting",
};

export const formatGitHubState = (state: string | null): string | null => {
  if (!state || !formatLocale()) return state;
  const code = state.toUpperCase();
  return Object.hasOwn(GITHUB_STATE_LABELS, code) ? t(GITHUB_STATE_LABELS[code]) : state;
};

export const formatGitHubCount = (value: number): string => {
  const locale = formatLocale();
  return locale ? value.toLocaleString(locale) : String(value);
};

export const formatGitHubDate = (value: string | null): string | null => {
  const locale = formatLocale();
  if (!value || !locale) return value;
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })
    : value;
};

export const formatChecksSummary = (summary: string): string => {
  const match = /^(\d+) (failing|pending|passing)$/.exec(summary);
  if (!match || !formatLocale()) return summary;
  const count = Number(match[1]);
  switch (match[2]) {
    case "failing": return plural(count, "1 failing", "{count} failing");
    case "pending": return plural(count, "1 pending check", "{count} pending checks");
    default: return plural(count, "1 passing", "{count} passing");
  }
};

export const summarizeChecksTone = (summary: string | null): string => {
  if (!summary) return "text-white/45";
  if (summary.includes("failing")) return "text-rose-300";
  if (summary.includes("pending")) return "text-amber-200";
  return "text-emerald-200";
};
