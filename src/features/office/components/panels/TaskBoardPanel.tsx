"use client";

import { t } from "@/i18n";

import type { ComponentProps } from "react";
import type { AgentState } from "@/features/agents/state/store";
import { TaskBoardView } from "@/features/office/tasks/TaskBoardView";
import type { TaskBoardCard, TaskBoardStatus, TaskBoardWriteCapabilities, UpdateTaskBoardCard } from "@/features/office/tasks/types";
import type { CronJobSummary } from "@/lib/cron/types";

export function TaskBoardPanel({
  agents,
  project,
  cardsByStatus,
  selectedCard,
  loadNativeTaskDetail,
  activeRuns,
  cronJobs,
  cronLoading,
  cronError,
  taskCaptureDebug,
  onCreateCard,
  writeCapabilities,
  onMoveCard,
  onSelectCard,
  onUpdateCard,
  onDeleteCard,
  onRefreshCronJobs,
}: {
  agents: AgentState[];
  project?: string | null;
  cardsByStatus: Record<TaskBoardStatus, TaskBoardCard[]>;
  selectedCard: TaskBoardCard | null;
  loadNativeTaskDetail?: ComponentProps<typeof TaskBoardView>["loadNativeTaskDetail"];
  activeRuns: Array<{ runId: string; agentId: string; label: string }>;
  cronJobs: CronJobSummary[];
  cronLoading: boolean;
  cronError: string | null;
  taskCaptureDebug?: ComponentProps<typeof TaskBoardView>["taskCaptureDebug"];
  onCreateCard: () => void;
  writeCapabilities?: TaskBoardWriteCapabilities;
  onMoveCard: (cardId: string, status: TaskBoardStatus) => void;
  onSelectCard: (cardId: string | null) => void;
  onUpdateCard: UpdateTaskBoardCard;
  onDeleteCard: (cardId: string) => void;
  onRefreshCronJobs: () => void;
}) {
  return (
    <TaskBoardView
      id="office-task-board"
      title={t("Hermes Tasks")}
      subtitle={t("The Hermes agent task lifecycle at a glance.")}
      project={project}
      agents={agents}
      cardsByStatus={cardsByStatus}
      selectedCard={selectedCard}
      loadNativeTaskDetail={loadNativeTaskDetail}
      activeRuns={activeRuns}
      cronJobs={cronJobs}
      cronLoading={cronLoading}
      cronError={cronError}
      taskCaptureDebug={taskCaptureDebug}
      onCreateCard={onCreateCard}
      writeCapabilities={writeCapabilities}
      onMoveCard={onMoveCard}
      onSelectCard={onSelectCard}
      onUpdateCard={onUpdateCard}
      onDeleteCard={onDeleteCard}
      onRefreshCronJobs={onRefreshCronJobs}
    />
  );
}
