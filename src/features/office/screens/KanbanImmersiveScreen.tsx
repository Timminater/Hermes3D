"use client";

import { t } from "@/i18n";
import { type ComponentProps, useCallback, useEffect, useRef } from "react";
import { X } from "lucide-react";
import { isCompositionKey } from "@/lib/isTypingTarget";

import type { AgentState } from "@/features/agents/state/store";
import { TaskBoardView } from "@/features/office/tasks/TaskBoardView";
import type { TaskBoardCard, TaskBoardStatus, TaskBoardWriteCapabilities, UpdateTaskBoardCard } from "@/features/office/tasks/types";
import type { CronJobSummary } from "@/lib/cron/types";

export function KanbanImmersiveScreen({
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
  onClose,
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
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isCompositionKey(event)) {
        event.stopPropagation();
        onClose();
      }
    },
    [onClose]
  );

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    dialog.focus();

    const trapFocus = (event: FocusEvent) => {
      if (!dialog.contains(event.target as Node)) {
        event.stopPropagation();
        dialog.focus();
      }
    };

    document.addEventListener("focusin", trapFocus);
    return () => {
      document.removeEventListener("focusin", trapFocus);
      previouslyFocused?.focus?.();
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Kanban Board")}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-3 sm:bg-transparent sm:px-7"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={dialogRef} tabIndex={-1} className="relative w-full max-w-[1280px] outline-none sm:w-[80vw]">
        <button
          type="button"
          onClick={onClose}
          aria-label={t("Close Kanban Board")}
          className="absolute right-1 top-1 z-10 sm:-right-5 sm:-top-5 flex h-10 w-10 items-center justify-center rounded-full border border-amber-400/20 bg-[#0e0b07]/90 text-amber-200/70 backdrop-blur-sm transition-colors hover:border-amber-400/40 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div
          className="flex h-[min(90dvh,800px)] w-full pt-10 sm:h-[min(75dvh,800px)] sm:pt-0 flex-col overflow-hidden rounded-2xl border border-amber-500/20 bg-[#0e0b07]/85 shadow-2xl outline-none backdrop-blur-md"
        >
          <div className="min-h-0 flex-1">
          <TaskBoardView
            title={t("Hermes Task Board")}
            subtitle={t("Inbox, schedules, live runs, approvals, and learned skills.")}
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
          </div>
        </div>
      </div>
    </div>
  );
}
