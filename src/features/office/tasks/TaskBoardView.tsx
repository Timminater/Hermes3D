"use client";

// The Hermes agent kanban board. Columns mirror the Hermes agent lifecycle
// (inbox -> scheduled -> working -> needs attention -> done) and cards carry
// the agent's fingerprints: source platform, model, skills used or learned,
// subagents spawned, and cron schedules.

import type { DragEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  AlarmClock,
  BrainCircuit,
  Inbox,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  SplitSquareHorizontal,
  Trash2,
} from "lucide-react";

import type { AgentState } from "@/features/agents/state/store";
import { formatLocale, getLocale, plural, t, tError } from "@/i18n";
import { isKanbanManagedTaskId, type LoadKanbanTaskDetail } from "@/lib/tasks/gateway";
import type { CronJobSummary } from "@/lib/cron/types";
import type { TaskBoardCard, TaskBoardStatus, TaskBoardWriteCapabilities, UpdateTaskBoardCard } from "@/features/office/tasks/types";
import { NativeTaskActivity } from "./NativeTaskActivity";
import { formatPlaybookCardDescription, formatTaskBoardNumber } from "./taskPresentation";

const STATUS_ORDER: TaskBoardStatus[] = [
  "inbox",
  "scheduled",
  "working",
  "needs_attention",
  "done",
];

const STATUS_META: Record<
  TaskBoardStatus,
  {
    label: string;
    hint: string;
    icon: typeof Inbox;
    headerClass: string;
    countClass: string;
    cardSelectedClass: string;
    cardIdleClass: string;
  }
> = {
  inbox: {
    label: "Inbox",
    hint: "Captured requests",
    icon: Inbox,
    headerClass: "text-sky-200/90",
    countClass: "bg-sky-400/15 text-sky-100",
    cardSelectedClass: "border-sky-400/40 bg-sky-500/[0.10]",
    cardIdleClass: "hover:border-sky-400/25 hover:bg-sky-500/[0.05]",
  },
  scheduled: {
    label: "Scheduled",
    hint: "Cron and playbooks",
    icon: AlarmClock,
    headerClass: "text-violet-200/90",
    countClass: "bg-violet-400/15 text-violet-100",
    cardSelectedClass: "border-violet-400/40 bg-violet-500/[0.10]",
    cardIdleClass: "hover:border-violet-400/25 hover:bg-violet-500/[0.05]",
  },
  working: {
    label: "Working",
    hint: "Agent executing",
    icon: Loader2,
    headerClass: "text-amber-200/90",
    countClass: "bg-amber-400/15 text-amber-100",
    cardSelectedClass: "border-amber-400/40 bg-amber-500/[0.10]",
    cardIdleClass: "hover:border-amber-400/25 hover:bg-amber-500/[0.05]",
  },
  needs_attention: {
    label: "Needs Attention",
    hint: "Approvals and errors",
    icon: ShieldAlert,
    headerClass: "text-rose-200/90",
    countClass: "bg-rose-400/15 text-rose-100",
    cardSelectedClass: "border-rose-400/40 bg-rose-500/[0.10]",
    cardIdleClass: "hover:border-rose-400/25 hover:bg-rose-500/[0.05]",
  },
  done: {
    label: "Done",
    hint: "Shipped and learned",
    icon: Sparkles,
    headerClass: "text-emerald-200/90",
    countClass: "bg-emerald-400/15 text-emerald-100",
    cardSelectedClass: "border-emerald-400/40 bg-emerald-500/[0.10]",
    cardIdleClass: "hover:border-emerald-400/25 hover:bg-emerald-500/[0.05]",
  },
};

const PLATFORM_LABELS: Record<string, string> = {
  telegram: "Telegram",
  discord: "Discord",
  slack: "Slack",
  whatsapp: "WhatsApp",
  signal: "Signal",
  email: "Email",
  cli: "CLI",
  web: "Web",
};

const formatPlatform = (channel: string | null) => {
  if (!channel) return null;
  const key = channel.trim().toLowerCase();
  return Object.hasOwn(PLATFORM_LABELS, key) ? t(PLATFORM_LABELS[key]) : channel.trim();
};

const formatRelativeTime = (value: string | null) => {
  if (!value) return t("No activity");
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return t("No activity");
  const delta = Math.max(0, Date.now() - at);
  if (delta < 60_000) return t("Just now");
  if (delta < 3_600_000) return t("{count}m ago", { count: formatTaskBoardNumber(Math.max(1, Math.floor(delta / 60_000))) });
  if (delta < 86_400_000) return t("{count}h ago", { count: formatTaskBoardNumber(Math.floor(delta / 3_600_000)) });
  return t("{count}d ago", { count: formatTaskBoardNumber(Math.floor(delta / 86_400_000)) });
};

const formatScheduledFor = (value: string | null) => {
  if (!value) return null;
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return value;
  const delta = at - Date.now();
  if (delta <= 0) return t("Due now");
  if (delta < 3_600_000) return t("In {count}m", { count: formatTaskBoardNumber(Math.max(1, Math.round(delta / 60_000))) });
  if (delta < 86_400_000) return t("In {count}h", { count: formatTaskBoardNumber(Math.round(delta / 3_600_000)) });
  return new Date(at).toLocaleString(formatLocale(), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const stopAndGetCardId = (event: DragEvent<HTMLElement>) => {
  event.preventDefault();
  event.stopPropagation();
  return event.dataTransfer.getData("text/task-card-id").trim();
};

function CardChip({
  icon: Icon,
  children,
  className = "border-white/10 text-white/55",
}: {
  icon?: typeof Inbox;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] ${className}`}
    >
      {Icon ? <Icon className="h-2.5 w-2.5" /> : null}
      {children}
    </span>
  );
}

export function TaskBoardView({
  id,
  title,
  subtitle,
  agents,
  cardsByStatus,
  selectedCard,
  project,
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
  id?: string;
  title: string;
  subtitle: string;
  project?: string | null;
  agents: AgentState[];
  cardsByStatus: Record<TaskBoardStatus, TaskBoardCard[]>;
  selectedCard: TaskBoardCard | null;
  loadNativeTaskDetail?: LoadKanbanTaskDetail;
  activeRuns: Array<{ runId: string; agentId: string; label: string }>;
  cronJobs: CronJobSummary[];
  cronLoading: boolean;
  cronError: string | null;
  taskCaptureDebug?: {
    lastStatus: "idle" | "detected" | "persisted" | "failed" | "unsupported";
    lastUpdatedAt: string | null;
    lastTitle: string | null;
    lastTaskId: string | null;
    lastSessionKey: string | null;
    lastMessage: string | null;
    detectedCount: number;
    visibleCardCount: number;
    totalCardCount: number;
    sharedTasksSupported: boolean;
    sharedTasksLoading: boolean;
    sharedTasksError: string | null;
  };
  onCreateCard: () => void;
  writeCapabilities?: TaskBoardWriteCapabilities;
  onMoveCard: (cardId: string, status: TaskBoardStatus) => void;
  onSelectCard: (cardId: string | null) => void;
  onUpdateCard: UpdateTaskBoardCard;
  onDeleteCard: (cardId: string) => void;
  onRefreshCronJobs: () => void;
}) {
  const canEdit = (id: string) => !isKanbanManagedTaskId(id) || writeCapabilities?.updateNative === true;
  const selectedIsNative = selectedCard ? isKanbanManagedTaskId(selectedCard.id) : false;
  const workingCount = cardsByStatus.working.length;
  const attentionCount = cardsByStatus.needs_attention.length;
  const playbooksById = new Map(cronJobs.map((job) => [job.id, job]));
  const learnedCount = STATUS_ORDER.reduce(
    (total, status) =>
      total + cardsByStatus[status].filter((card) => card.learnedSkill).length,
    0,
  );

  return (
    <section id={id} className="flex h-full min-h-0 flex-col bg-transparent text-white">
      <div className="border-b border-emerald-500/10 bg-[#070b09]/25 px-4 py-3 backdrop-blur-[1px]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.22em] text-emerald-200/85">
              <span aria-hidden className="text-[13px] leading-none">☤</span>
              {title}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-white/40">
              <span>{subtitle}</span>
              <span className="text-amber-200/70">{t("{count} working", { count: formatTaskBoardNumber(workingCount) })}</span>
              {attentionCount > 0 ? (
                <span className="text-rose-300/80">{t("{count} need attention", { count: formatTaskBoardNumber(attentionCount) })}</span>
              ) : null}
              {learnedCount > 0 ? (
                <span className="text-emerald-300/70">{plural(learnedCount, "{count} skill learned", "{count} skills learned")}</span>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefreshCronJobs}
              className="rounded border border-white/10 bg-white/5 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-white/70 transition-colors hover:border-white/20 hover:text-white"
            >
              {cronLoading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : t("Refresh")}
            </button>
            <button
              type="button"
              onClick={onCreateCard}
              disabled={writeCapabilities?.create === false}
              className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-emerald-100 transition-colors hover:border-emerald-400/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              {t("New Task")}
            </button>
          </div>
        </div>
        {project ? <p className="mt-2 break-all text-xs text-sky-200">{t("Studio project · {project}", { project })}</p> : null}
        {cronError ? (
          <div className="mt-2 rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono text-[11px] text-rose-100">
            {tError(cronError)}
          </div>
        ) : null}
        {taskCaptureDebug ? (
          <details className="mt-2 rounded border border-amber-400/20 bg-amber-400/5 px-3 py-2 font-mono text-[11px] text-amber-50">
            <summary className="cursor-pointer list-none select-none">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] uppercase tracking-[0.14em] text-amber-100/75">
                <span>{t("Capture debug")}</span>
                <span>{t("Status: {status}", { status: t(taskCaptureDebug.lastStatus) })}</span>
                <span>{t("Visible cards: {count}", { count: formatTaskBoardNumber(taskCaptureDebug.visibleCardCount) })}</span>
                <span>{t("Tracked cards: {count}", { count: formatTaskBoardNumber(taskCaptureDebug.totalCardCount) })}</span>
                <span>{t("Detected: {count}", { count: formatTaskBoardNumber(taskCaptureDebug.detectedCount) })}</span>
              </div>
            </summary>
            <div className="mt-2 grid gap-1 text-white/80">
              <div>{t("Last request: {title}", { title: taskCaptureDebug.lastTitle ?? t("None yet.") })}</div>
              <div>{t("Last task id: {id}", { id: taskCaptureDebug.lastTaskId ?? "-" })}</div>
              <div>{t("Session/thread: {session}", { session: taskCaptureDebug.lastSessionKey ?? "-" })}</div>
              <div>{t("Last update: {time}", { time: formatRelativeTime(taskCaptureDebug.lastUpdatedAt) })}</div>
              <div>
                {t("Shared store: {status}", { status: taskCaptureDebug.sharedTasksSupported
                  ? taskCaptureDebug.sharedTasksLoading
                    ? t("Syncing.")
                    : t("Available.")
                  : t("Unavailable.") })}
              </div>
              <div>
                {t("Note: {message}", { message: taskCaptureDebug.lastMessage ? tError(taskCaptureDebug.lastMessage) : t("Waiting for inbound request detection.") })}
              </div>
              {taskCaptureDebug.sharedTasksError ? (
                <div className="text-rose-200">
                  {t("Store error: {message}", { message: tError(taskCaptureDebug.sharedTasksError) })}
                </div>
              ) : null}
            </div>
          </details>
        ) : null}
      </div>

      <div
        className={`grid min-h-0 flex-1 grid-cols-1 overflow-hidden ${selectedCard ? "sm:grid-cols-[minmax(0,1fr)_300px]" : ""}`}
      >
        <div className={`min-h-0 overflow-auto px-4 py-4 ${selectedCard ? "hidden sm:block" : ""}`}>
          <div className="grid min-w-[760px] grid-cols-5 gap-3">
            {STATUS_ORDER.map((status) => {
              const meta = STATUS_META[status];
              const cards = cardsByStatus[status];
              const ColumnIcon = meta.icon;
              return (
                <div
                  key={status}
                  onDragOver={(event) => {
                    event.preventDefault();
                  }}
                  onDrop={(event) => {
                    const cardId = stopAndGetCardId(event);
                    if (!cardId || !canEdit(cardId)) return;
                    onMoveCard(cardId, status);
                  }}
                  className="flex min-h-[420px] flex-col rounded-xl border border-white/10 bg-black/14 backdrop-blur-[1px]"
                >
                  <div className="border-b border-white/8 px-3 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div
                        className={`flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.16em] ${meta.headerClass}`}
                      >
                        <ColumnIcon
                          className={`h-3 w-3 ${status === "working" && cards.length > 0 ? "animate-spin [animation-duration:3s]" : ""}`}
                        />
                        {t(meta.label)}
                      </div>
                      <div
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${meta.countClass}`}
                      >
                        {formatTaskBoardNumber(cards.length)}
                      </div>
                    </div>
                    <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.14em] text-white/25">
                      {t(meta.hint)}
                    </div>
                  </div>
                  <div className="flex-1 space-y-2 overflow-y-auto p-3">
                    {cards.length === 0 ? (
                      <div className="rounded border border-dashed border-white/10 px-3 py-4 text-center font-mono text-[10px] uppercase tracking-[0.16em] text-white/25">
                        {t("Drop a card here.")}
                      </div>
                    ) : (
                      cards.map((card) => {
                        const platform = formatPlatform(card.channel);
                        const scheduled = formatScheduledFor(card.scheduledFor);
                        const playbook = card.isInferred && card.source === "playbook" && card.playbookJobId
                          ? playbooksById.get(card.playbookJobId) : undefined;
                        const description = getLocale() === "nl" && playbook && card.description === formatPlaybookCardDescription(playbook, "en")
                          ? formatPlaybookCardDescription(playbook) : card.description;
                        return (
                          <button
                            key={card.id}
                            type="button"
                            draggable={canEdit(card.id)}
                            aria-label={t("{title} — {status}.{hint}", {
                              title: card.title,
                              status: t(meta.label),
                              hint: canEdit(card.id) ? t(" Arrow keys to move between columns.") : "",
                            })}
                            onDragStart={(event) => {
                              event.dataTransfer.setData("text/task-card-id", card.id);
                              event.dataTransfer.effectAllowed = "move";
                            }}
                            onClick={() =>
                              onSelectCard(selectedCard?.id === card.id ? null : card.id)
                            }
                            onKeyDown={(event: ReactKeyboardEvent) => {
                              if (!canEdit(card.id)) return;
                              const currentIdx = STATUS_ORDER.indexOf(card.status);
                              if (
                                event.key === "ArrowRight" &&
                                currentIdx < STATUS_ORDER.length - 1
                              ) {
                                event.preventDefault();
                                onMoveCard(card.id, STATUS_ORDER[currentIdx + 1]!);
                              } else if (event.key === "ArrowLeft" && currentIdx > 0) {
                                event.preventDefault();
                                onMoveCard(card.id, STATUS_ORDER[currentIdx - 1]!);
                              }
                            }}
                            className={`flex w-full flex-col rounded-lg border px-3 py-3 text-left transition-colors ${
                              selectedCard?.id === card.id
                                ? meta.cardSelectedClass
                                : `border-white/8 bg-black/12 ${meta.cardIdleClass}`
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="line-clamp-2 text-sm font-medium text-white/90">
                                {card.title}
                              </div>
                              {card.learnedSkill ? (
                                <span
                                  title={t("This task taught the agent a new skill.")}
                                  className="rounded border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-emerald-200"
                                >
                                  {t("☤ skill")}
                                </span>
                              ) : null}
                            </div>
                            {description ? (
                              <div className="mt-2 line-clamp-3 text-[12px] leading-5 text-white/55">
                                {description}
                              </div>
                            ) : null}
                            <div className="mt-3 flex flex-wrap items-center gap-1.5">
                              {platform ? <CardChip>{platform}</CardChip> : null}
                              {card.model ? (
                                <CardChip
                                  icon={BrainCircuit}
                                  className="border-sky-400/20 text-sky-200/70"
                                >
                                  {card.model}
                                </CardChip>
                              ) : null}
                              {card.skills.length > 0 ? (
                                <CardChip
                                  icon={Sparkles}
                                  className="border-emerald-400/20 text-emerald-200/70"
                                >
                                  {card.skills.length === 1
                                    ? card.skills[0]
                                    : t("{count} skills", { count: formatTaskBoardNumber(card.skills.length) })}
                                </CardChip>
                              ) : null}
                              {card.subagentCount > 0 ? (
                                <CardChip
                                  icon={SplitSquareHorizontal}
                                  className="border-violet-400/20 text-violet-200/70"
                                >
                                  {plural(card.subagentCount, "{count} subagent", "{count} subagents")}
                                </CardChip>
                              ) : null}
                              {scheduled ? (
                                <CardChip
                                  icon={AlarmClock}
                                  className="border-violet-400/20 text-violet-200/70"
                                >
                                  {scheduled}
                                </CardChip>
                              ) : null}
                              {card.runId ? <CardChip>{t("Run linked")}</CardChip> : null}
                              {card.playbookJobId ? <CardChip>{t("Playbook")}</CardChip> : null}
                            </div>
                            <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-white/32">
                              <span>{card.assignedAgentId ?? t("Unassigned")}</span>
                              <span>{formatRelativeTime(card.lastActivityAt ?? card.updatedAt)}</span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {selectedCard ? (
          <aside className="flex min-h-0 flex-col border-l border-white/8 bg-black/25">
            <div className="flex items-center justify-between border-b border-white/8 px-4 py-3">
              <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/45">
                {t("Task Details")}
              </div>
              <button
                type="button"
                onClick={() => onSelectCard(null)}
                aria-label={t("Close task details")}
                className="font-mono text-[10px] uppercase tracking-[0.14em] text-white/40 hover:text-white/70"
              >
                {t("Close")}
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
                  {t("Title")}
                </span>
                <input
                  disabled={!canEdit(selectedCard.id)}
                  value={selectedCard.title}
                  maxLength={500}
                  onBlur={() => onUpdateCard(selectedCard.id, { title: selectedCard.title }, "save")}
                  onChange={(event) =>
                    onUpdateCard(selectedCard.id, { title: event.target.value }, "draft")
                  }
                  className="rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
                  {t("Description")}
                </span>
                <textarea
                  disabled={!canEdit(selectedCard.id)}
                  rows={4}
                  value={selectedCard.description}
                  maxLength={5000}
                  onBlur={() => onUpdateCard(selectedCard.id, { description: selectedCard.description }, "save")}
                  onChange={(event) =>
                    onUpdateCard(selectedCard.id, { description: event.target.value }, "draft")
                  }
                  className="rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none"
                />
              </label>

              <button
                type="button"
                className="ui-btn-secondary px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40"
                disabled={!canEdit(selectedCard.id)}
                onClick={() => onUpdateCard(selectedCard.id, {
                  title: selectedCard.title,
                  description: selectedCard.description,
                }, "save")}
              >
                {t("Save task text")}
              </button>

              {selectedIsNative && (loadNativeTaskDetail ? (
                <NativeTaskActivity key={selectedCard.id} taskId={selectedCard.id} load={loadNativeTaskDetail} />
              ) : (
                <p className="text-xs text-white/55">{t("Native task activity is unavailable on this connection.")}</p>
              ))}

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
                  {t("Status")}
                </span>
                <select
                  disabled={!canEdit(selectedCard.id)}
                  value={selectedCard.status}
                  onChange={(event) =>
                    onMoveCard(selectedCard.id, event.target.value as TaskBoardStatus)
                  }
                  className="rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none"
                >
                  {STATUS_ORDER.map((status) => (
                    <option key={status} value={status}>
                      {t(STATUS_META[status].label)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
                  {t("Assigned agent")}
                </span>
                <select
                  disabled={!canEdit(selectedCard.id)}
                  value={selectedCard.assignedAgentId ?? ""}
                  onChange={(event) =>
                    onUpdateCard(selectedCard.id, {
                      assignedAgentId: event.target.value || null,
                    })
                  }
                  className="rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none"
                >
                  <option value="">{t("Unassigned")}</option>
                  {agents.map((agent) => (
                    <option key={agent.agentId} value={agent.agentId}>
                      {agent.name || agent.agentId}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
                  {t("Platform")}
                </span>
                <input
                  disabled={selectedIsNative}
                  value={selectedCard.channel ?? ""}
                  placeholder="telegram, discord, slack, cli…"
                  onChange={(event) =>
                    onUpdateCard(selectedCard.id, {
                      channel: event.target.value || null,
                    })
                  }
                  className="rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
                  {t("Model")}
                </span>
                <input
                  disabled={selectedIsNative}
                  value={selectedCard.model ?? ""}
                  placeholder="hermes-4-405b"
                  onChange={(event) =>
                    onUpdateCard(selectedCard.id, {
                      model: event.target.value || null,
                    })
                  }
                  className="rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
                  {t("Skills (comma separated)")}
                </span>
                <input
                  disabled={selectedIsNative}
                  value={selectedCard.skills.join(", ")}
                  placeholder="github-review, deploy-checklist"
                  onChange={(event) =>
                    onUpdateCard(selectedCard.id, {
                      skills: event.target.value
                        .split(",")
                        .map((entry) => entry.trim())
                        .filter(Boolean),
                    })
                  }
                  className="rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none"
                />
              </label>

              <label className="flex items-center justify-between gap-2 rounded border border-emerald-400/15 bg-emerald-400/5 px-3 py-2">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-emerald-100/70">
                  {t("☤ Learned a new skill")}
                </span>
                <input
                  disabled={selectedIsNative}
                  type="checkbox"
                  checked={selectedCard.learnedSkill}
                  onChange={(event) =>
                    onUpdateCard(selectedCard.id, { learnedSkill: event.target.checked })
                  }
                  className="h-4 w-4 accent-emerald-400"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
                  {t("Linked active run")}
                </span>
                <select
                  disabled={selectedIsNative}
                  value={selectedCard.runId ?? ""}
                  onChange={(event) =>
                    onUpdateCard(selectedCard.id, { runId: event.target.value || null })
                  }
                  className="rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none"
                >
                  <option value="">{t("No linked run")}</option>
                  {activeRuns.map((run) => (
                    <option key={run.runId} value={run.runId}>
                      {run.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
                  {t("Linked playbook")}
                </span>
                <select
                  disabled={selectedIsNative}
                  value={selectedCard.playbookJobId ?? ""}
                  onChange={(event) =>
                    onUpdateCard(selectedCard.id, {
                      playbookJobId: event.target.value || null,
                    })
                  }
                  className="rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none"
                >
                  <option value="">{t("No linked playbook")}</option>
                  {cronJobs.map((job) => (
                    <option key={job.id} value={job.id}>
                      {job.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
                  {t("Notes")}
                </span>
                <textarea
                  disabled={selectedIsNative}
                  rows={3}
                  value={selectedCard.notes.join("\n")}
                  onChange={(event) =>
                    onUpdateCard(selectedCard.id, {
                      notes: event.target.value
                        .split("\n")
                        .map((entry) => entry.trim())
                        .filter(Boolean),
                    })
                  }
                  className="rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none"
                />
              </label>

              <div className="space-y-2 rounded border border-white/8 bg-white/[0.03] px-3 py-3 font-mono text-[10px] uppercase tracking-[0.14em] text-white/38">
                <div>{t("Source: {source}.", { source: t(selectedCard.source.replaceAll("_", " ")) })}</div>
                {!selectedIsNative && selectedCard.project ? <div className="break-all">{t("Project · {project}", { project: selectedCard.project })}</div> : null}
                {selectedCard.subagentCount > 0 ? (
                  <div>{t("Subagents spawned: {count}.", { count: formatTaskBoardNumber(selectedCard.subagentCount) })}</div>
                ) : null}
                {selectedCard.scheduledFor ? (
                  <div>{t("Scheduled: {time}.", { time: new Date(selectedCard.scheduledFor).toLocaleString(formatLocale()) })}</div>
                ) : null}
                <div>{t("Created: {time}.", { time: new Date(selectedCard.createdAt).toLocaleString(formatLocale()) })}</div>
                <div>{t("Updated: {time}.", { time: new Date(selectedCard.updatedAt).toLocaleString(formatLocale()) })}</div>
              </div>

              <button
                type="button"
                disabled={selectedIsNative && writeCapabilities?.deleteNative !== true}
                onClick={() => {
                  if (selectedIsNative &&
                    !window.confirm(t("Permanently delete “{title}” from Hermes Kanban?", { title: selectedCard.title }))) return;
                  onDeleteCard(selectedCard.id);
                }}
                className="inline-flex items-center gap-2 rounded border border-rose-500/25 bg-rose-500/10 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.16em] text-rose-100 transition-colors hover:border-rose-400/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t("Delete Task")}
              </button>
            </div>
          </aside>
        ) : null}
      </div>
    </section>
  );
}
