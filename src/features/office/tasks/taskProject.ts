import type { TaskBoardCard } from "@/features/office/tasks/types";
import { normalizeGitHubProject } from "@/lib/office/githubProject";
import { isKanbanManagedTaskId } from "@/lib/tasks/gateway";

export function matchesTaskProject(card: TaskBoardCard, project: string): boolean {
  return !isKanbanManagedTaskId(card.id) && normalizeGitHubProject(card.project) === project;
}

export function isTaskVisibleForProject(card: TaskBoardCard, project: string | null | undefined): boolean {
  return isKanbanManagedTaskId(card.id) ||
    project === null || (project !== undefined && matchesTaskProject(card, project));
}
