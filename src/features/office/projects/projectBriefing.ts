import { matchesTaskProject } from "@/features/office/tasks/taskProject";
import type { TaskBoardCard } from "@/features/office/tasks/types";
import type { GitHubPullRequestSummary } from "@/lib/office/github";
import { githubPullRequestSource, normalizeGitHubProject } from "@/lib/office/githubProject";

type BriefingEvidence = {
  title: string;
  detail: string;
  source: { type: "task"; id: string } | { type: "pull"; url: string; number: number };
};

const taskDetails = {
  inbox: "Triage this inbox task",
  scheduled: "Check this scheduled task",
  working: "In progress",
  needs_attention: "Needs attention",
  done: "Marked done",
};

export function buildProjectBriefing({
  project,
  tasks,
  pullRequests,
  today,
}: {
  project: string;
  tasks: TaskBoardCard[];
  pullRequests: GitHubPullRequestSummary[];
  today: Date;
}) {
  const active: BriefingEvidence[] = [];
  const blockers: BriefingEvidence[] = [];
  const next: BriefingEvidence[] = [];
  const completed: BriefingEvidence[] = [];
  const day = today.toDateString();

  for (const task of tasks) {
    if (task.isArchived || task.isInferred || !matchesTaskProject(task, project)) continue;
    const item: BriefingEvidence = {
      title: task.title,
      detail: taskDetails[task.status],
      source: { type: "task", id: task.id },
    };
    if (task.status === "needs_attention") blockers.push(item);
    if (task.status === "working") active.push(item);
    if (task.status === "inbox" || task.status === "scheduled") next.push(item);
    if (task.status === "done" && new Date(task.updatedAt).toDateString() === day) completed.push(item);
  }

  for (const pull of pullRequests) {
    const url = githubPullRequestSource(project, pull.number);
    if (!url || normalizeGitHubProject(pull.repo) !== project || pull.url.toLowerCase() !== url) continue;
    const source = { type: "pull" as const, url, number: pull.number };
    const reasons = [
      pull.reviewDecision === "CHANGES_REQUESTED" ? "Changes requested" : null,
      pull.statusSummary?.endsWith(" failing") ? `${pull.statusSummary} checks` : null,
    ].filter(Boolean);
    if (reasons.length) {
      blockers.push({ title: pull.title, source, detail: reasons.join(" · ") });
    } else if (pull.isDraft) {
      active.push({ title: pull.title, source, detail: "Draft pull request" });
    } else if (pull.statusSummary?.endsWith(" pending")) {
      active.push({ title: pull.title, source, detail: `${pull.statusSummary} checks` });
    } else {
      const detail = pull.reviewDecision === "APPROVED" ? "Review approved, pull request open" : "Review this open pull request";
      next.push({ title: pull.title, source, detail });
    }
  }

  return [
    { title: "Blockers", items: blockers },
    { title: "In progress", items: active },
    { title: "Next steps", items: next },
    { title: "Done and updated today", items: completed },
  ];
}
