import { expect, it } from "vitest";

import { buildProjectBriefing } from "@/features/office/projects/projectBriefing";
import { isTaskVisibleForProject } from "@/features/office/tasks/taskProject";
import type { TaskBoardCard } from "@/features/office/tasks/types";
import type { GitHubPullRequestSummary } from "@/lib/office/github";
import { normalizeStudioSettings, resolveTaskBoardPreference } from "@/lib/studio/settings";

const gateway = "ws://fixture.invalid";
const project = "work-org/app";
const today = new Date(2026, 11, 12, 12);
const yesterday = new Date(2026, 11, 11, 12);

function cards(records: Array<Partial<TaskBoardCard> & Pick<TaskBoardCard, "id">>) {
  const settings = normalizeStudioSettings({
    taskBoard: { [gateway]: { cards: records.map((record) => ({ title: record.id, ...record })) } },
  });
  return resolveTaskBoardPreference(settings, gateway).cards;
}

function pull(number: number, patch: Partial<GitHubPullRequestSummary> = {}): GitHubPullRequestSummary {
  return {
    number, title: `PR ${number}`, url: `https://github.com/${project}/pull/${number}`,
    repo: project, updatedAt: null, author: "tester", isDraft: false, labels: [],
    statusSummary: null, reviewDecision: null, headRefName: null, baseRefName: null,
    ...patch,
  };
}

it("filters Studio cards in a reversible view and keeps the existing Hermes scope", () => {
  const tasks = cards([
    { id: "matching", project: "Work-Org/APP" },
    { id: "legacy" },
    { id: "others", project: "work-org/other" },
    { id: "kanban:backend:t_native" },
  ]);
  expect(tasks.filter((task) => isTaskVisibleForProject(task, project)).map((task) => task.id))
    .toEqual(["matching", "kanban:backend:t_native"]);
  expect(tasks.filter((task) => isTaskVisibleForProject(task, null))).toEqual(tasks);
});

it("builds a briefing from scoped task statuses and pull request evidence", () => {
  const tasks = cards([
    { id: "current", status: "working", project },
    { id: "blocked", status: "needs_attention", project },
    { id: "ready", status: "inbox", project },
    { id: "done", status: "done", updatedAt: today.toISOString(), project },
    { id: "old", status: "done", updatedAt: yesterday.toISOString(), project },
    { id: "unscoped", status: "working" },
    { id: "no-match", status: "working", project: "work-org/other" },
    { id: "kanban:backend:t_native", status: "working", project },
    { id: "inferred", isInferred: true, status: "working", project },
    { id: "archived", isArchived: true, status: "working", project },
  ]);
  const result = buildProjectBriefing({
    project, tasks, today,
    pullRequests: [
      pull(1, { reviewDecision: "CHANGES_REQUESTED", statusSummary: "2 failing" }),
      pull(2, { isDraft: true }),
      pull(3),
      pull(4, { url: "https://github.com/work-org/other/pull/4" }),
    ],
  });
  expect(result.map(({ items }) => items.map(({ title }) => title))).toEqual([
    ["blocked", "PR 1"], ["current", "PR 2"], ["ready", "PR 3"], ["done"],
  ]);
  expect(result[0].items).toEqual([
    { title: "blocked", detail: "Needs attention", source: { type: "task", id: "blocked" } },
    { title: "PR 1", detail: "Changes requested · 2 failing checks",
      source: { type: "pull", number: 1, url: `https://github.com/${project}/pull/1` } },
  ]);
});
