import { createElement, useState, type ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TaskBoardView } from "@/features/office/tasks/TaskBoardView";
import { formatPlaybookCardDescription } from "@/features/office/tasks/taskPresentation";
import type { TaskBoardCard, UpdateTaskBoardCard } from "@/features/office/tasks/types";
import type { AgentState } from "@/features/agents/state/store";
import type { CronJobSummary } from "@/lib/cron/types";
import type { GatewayKanbanTaskDetail } from "@/lib/tasks/gateway";

afterEach(cleanup);

const createCard = (overrides: Partial<TaskBoardCard> = {}): TaskBoardCard => ({
  id: "task-1",
  title: "New task",
  description: "",
  status: "inbox",
  source: "hermes3d_manual",
  sourceEventId: null,
  assignedAgentId: null,
  createdAt: "2026-03-29T10:00:00.000Z",
  updatedAt: "2026-03-29T10:00:00.000Z",
  playbookJobId: null,
  runId: null,
  channel: null,
  externalThreadId: null,
  lastActivityAt: null,
  notes: [],
  isArchived: false,
  isInferred: false,
  model: null,
  skills: [],
  subagentCount: 0,
  scheduledFor: null,
  learnedSkill: false,
  ...overrides,
});

const createAgent = (): AgentState => ({
  agentId: "agent-1",
  name: "Agent One",
  sessionKey: "agent:agent-1:main",
  status: "idle",
  sessionCreated: true,
  awaitingUserInput: false,
  hasUnseenActivity: false,
  outputLines: [],
  lastResult: null,
  lastDiff: null,
  runId: null,
  runStartedAt: null,
  streamText: null,
  thinkingTrace: null,
  latestOverride: null,
  latestOverrideKind: null,
  lastAssistantMessageAt: null,
  lastActivityAt: null,
  latestPreview: null,
  lastUserMessage: null,
  draft: "",
  sessionSettingsSynced: true,
  historyLoadedAt: null,
  historyFetchLimit: null,
  historyFetchedCount: null,
  historyMaybeTruncated: false,
  toolCallingEnabled: true,
  showThinkingTraces: true,
  model: "openai/gpt-5",
  thinkingLevel: "medium",
  avatarSeed: "seed-1",
  avatarUrl: null,
});

const createCronJob = (): CronJobSummary => ({
  id: "job-1",
  name: "Morning review",
  agentId: "agent-1",
  enabled: true,
  updatedAtMs: Date.now(),
  schedule: { kind: "every", everyMs: 60_000 },
  sessionTarget: "isolated",
  wakeMode: "now",
  payload: { kind: "agentTurn", message: "Review new tasks." },
  state: {},
});

const boardProps = (card: TaskBoardCard): ComponentProps<typeof TaskBoardView> => ({
  title: "Kanban",
  subtitle: "Track tasks.",
  agents: [],
  cardsByStatus: { inbox: [card], scheduled: [], working: [], needs_attention: [], done: [] },
  selectedCard: card,
  activeRuns: [],
  cronJobs: [],
  cronLoading: false,
  cronError: null,
  onCreateCard: vi.fn(),
  onMoveCard: vi.fn(),
  onSelectCard: vi.fn(),
  onUpdateCard: vi.fn(),
  onDeleteCard: vi.fn(),
  onRefreshCronJobs: vi.fn(),
});

const activity = (board: string, extra: Partial<GatewayKanbanTaskDetail> = {}): GatewayKanbanTaskDetail => ({
  id: `kanban:${board}:task-1`, board, taskId: "task-1", status: "ready", currentRunId: null,
  blockKind: null, summary: null, result: null,
  events: { total: 0, items: [] },
  comments: { total: 0, items: [] },
  runs: { total: 0, items: [] },
  ...extra,
});

describe("TaskBoardView", () => {
  it("routes task edits through callbacks", () => {
    const onCreateCard = vi.fn();
    const onMoveCard = vi.fn();
    const onSelectCard = vi.fn();
    const onUpdateCard = vi.fn();
    const onDeleteCard = vi.fn();
    const onRefreshCronJobs = vi.fn();
    function ControlledBoard() {
      const [selectedCard, setSelectedCard] = useState(createCard);
      const updateCard: UpdateTaskBoardCard = (...args) => {
        onUpdateCard(...args);
        if (args[2] === "draft") setSelectedCard((card) => ({ ...card, ...args[1] }));
      };
      return createElement(TaskBoardView, {
        title: "Kanban",
        subtitle: "Track tasks.",
        agents: [createAgent()],
        cardsByStatus: {
          inbox: [selectedCard],
          scheduled: [],
          working: [],
          needs_attention: [],
          done: [],
        },
        selectedCard,
        activeRuns: [{ runId: "run-1", agentId: "agent-1", label: "Agent One" }],
        cronJobs: [createCronJob()],
        cronLoading: false,
        cronError: null,
        onCreateCard,
        onMoveCard,
        onSelectCard,
        onUpdateCard: updateCard,
        onDeleteCard,
        onRefreshCronJobs,
      });
    }

    render(createElement(ControlledBoard));

    fireEvent.click(screen.getAllByRole("button", { name: /new task/i })[0]!);
    fireEvent.click(screen.getByRole("button", { name: /refresh/i }));
    fireEvent.click(screen.getAllByRole("button", { name: /new task/i })[1]!);
    const title = "Create marketing website ";
    const description = "  First line\nSecond line  ";
    const titleInput = screen.getByLabelText("Title");
    const descriptionInput = screen.getByLabelText("Description");
    fireEvent.change(titleInput, { target: { value: title } });
    fireEvent.change(descriptionInput, { target: { value: description } });
    expect(titleInput).toHaveValue(title);
    expect(descriptionInput).toHaveValue(description);
    expect(onUpdateCard.mock.calls).toEqual([
      ["task-1", { title }, "draft"],
      ["task-1", { description }, "draft"],
    ]);
    fireEvent.blur(titleInput);
    fireEvent.blur(descriptionInput);
    fireEvent.change(screen.getByLabelText("Status"), {
      target: { value: "working" },
    });
    fireEvent.change(screen.getByLabelText("Assigned agent"), {
      target: { value: "agent-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /delete task/i }));

    expect(onCreateCard).toHaveBeenCalledTimes(1);
    expect(onRefreshCronJobs).toHaveBeenCalledTimes(1);
    expect(onSelectCard).toHaveBeenCalledWith(null);
    expect(onUpdateCard).toHaveBeenNthCalledWith(3, "task-1", { title }, "save");
    expect(onUpdateCard).toHaveBeenNthCalledWith(4, "task-1", { description }, "save");
    expect(onMoveCard).toHaveBeenCalledWith("task-1", "working");
    expect(onUpdateCard).toHaveBeenCalledWith("task-1", { assignedAgentId: "agent-1" });
    expect(onDeleteCard).toHaveBeenCalledWith("task-1");
  });

  it("loads native activity only on request and presents the resulting task timeline and runs", async () => {
    const detail = activity("active", {
      events: { total: 1, items: [{ id: "10", kind: "review_requested", occurredAt: null, runId: "2" }] },
      comments: { total: 1, items: [{ id: "11", author: "operator", body: "Check the review", occurredAt: null }] },
      runs: { total: 1, items: [{ id: "2", profile: "qa-worker", status: "review", outcome: null,
        startedAt: null, endedAt: null, summary: "Ran the checks", error: null }] },
    });
    const loadNativeTaskDetail = vi.fn().mockResolvedValue(detail);
    const props = boardProps(createCard({ id: detail.id, description: " Draft content\n " }));
    render(createElement(TaskBoardView, { ...props, loadNativeTaskDetail }));

    expect(loadNativeTaskDetail).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show native activity" }));
    await screen.findByText("review requested");
    expect(screen.getAllByText("Run #2")).toHaveLength(2);
    expect(screen.getByText("qa-worker")).toBeInTheDocument();
    expect(screen.getByText("Check the review")).toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toHaveValue(" Draft content\n ");
    expect(loadNativeTaskDetail.mock.calls).toEqual([[detail.id]]);
    expect(props.onUpdateCard).not.toHaveBeenCalled();
  });

  it("localizes Dutch native activity and statuses without changing user text or task IDs", async () => {
    const previousLanguage = document.documentElement.lang;
    document.documentElement.lang = "nl";
    try {
      const detail = activity("active", {
        summary: "Review requested",
        events: { total: 1, items: [{ id: "10", kind: "review_requested", occurredAt: null, runId: null }] },
      });
      const loadNativeTaskDetail = vi.fn().mockResolvedValue(detail);
      const props = boardProps(createCard({ id: detail.id, title: "Scheduled" }));
      render(createElement(TaskBoardView, { ...props, loadNativeTaskDetail, writeCapabilities: {
        create: true, updateNative: true, deleteNative: true,
      } }));

      expect(screen.getByLabelText("Titel")).toHaveValue("Scheduled");
      expect(screen.getByRole("option", { name: "Gepland" })).toHaveValue("scheduled");
      fireEvent.change(screen.getByLabelText("Status"), { target: { value: "scheduled" } });
      expect(props.onMoveCard).toHaveBeenCalledWith(detail.id, "scheduled");
      fireEvent.click(screen.getByRole("button", { name: "Taakactiviteit uit Hermes tonen" }));
      expect(await screen.findByText("Beoordeling aangevraagd")).toBeInTheDocument();
      expect(screen.getByText("Review requested")).toBeInTheDocument();
      expect(loadNativeTaskDetail).toHaveBeenCalledWith(detail.id);
    } finally {
      document.documentElement.lang = previousLanguage;
    }
  });

  it("keeps the canonical playbook description editable in Dutch and localizes the generated card preview", () => {
    const previousLanguage = document.documentElement.lang;
    document.documentElement.lang = "nl";
    try {
      const job = createCronJob();
      const description = formatPlaybookCardDescription(job, "en");
      const localized = formatPlaybookCardDescription(job, "nl");
      expect(description).toEqual("Every 1m\nReview new tasks.");
      expect(localized).not.toEqual(description);
      const card = createCard({ description, source: "playbook", isInferred: true, playbookJobId: job.id });
      const props = boardProps(card);
      render(createElement(TaskBoardView, { ...props, cronJobs: [job] }));

      const preview = screen.getByRole("button", { name: /New task — Postvak in/ });
      expect(preview).toHaveTextContent(localized.replace("\n", " "));
      expect(screen.getByLabelText("Beschrijving")).toHaveValue(description);
      expect(props.onUpdateCard).not.toHaveBeenCalled();
    } finally {
      document.documentElement.lang = previousLanguage;
    }
  });

  it("ignores a late reply from another board and can retry a failed or empty fetch", async () => {
    let resolveOld!: (result: GatewayKanbanTaskDetail) => void;
    const first = activity("first", { summary: "Old response" });
    const second = activity("second");
    const loadNativeTaskDetail = vi.fn()
      .mockImplementationOnce(() => new Promise<GatewayKanbanTaskDetail>((resolve) => { resolveOld = resolve; }))
      .mockRejectedValueOnce(new Error("Task not found"))
      .mockResolvedValueOnce(second);
    const { rerender } = render(createElement(TaskBoardView, {
      ...boardProps(createCard({ id: first.id })), loadNativeTaskDetail,
    }));
    fireEvent.click(screen.getByRole("button", { name: "Show native activity" }));
    expect(screen.getByRole("status")).toHaveTextContent("Loading native task activity");

    const secondProps = boardProps(createCard({ id: second.id }));
    rerender(createElement(TaskBoardView, { ...secondProps, loadNativeTaskDetail }));
    fireEvent.click(screen.getByRole("button", { name: "Show native activity" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Task not found");
    expect(screen.queryByText("No events recorded.")).not.toBeInTheDocument();
    await act(async () => resolveOld(first));
    expect(screen.queryByText("Old response")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry activity" }));
    expect(await screen.findByText("No events recorded.")).toBeInTheDocument();
    expect(screen.getByText("No runs recorded.")).toBeInTheDocument();
    expect(loadNativeTaskDetail.mock.calls).toEqual([[first.id], [second.id], [second.id]]);

    rerender(createElement(TaskBoardView, secondProps));
    expect(screen.getByText("Native task activity is unavailable on this connection.")).toBeInTheDocument();
    expect(screen.queryByText("No events recorded.")).not.toBeInTheDocument();
    rerender(createElement(TaskBoardView, { ...boardProps(createCard()), loadNativeTaskDetail }));
    expect(screen.queryByRole("button", { name: "Show native activity" })).not.toBeInTheDocument();
    expect(loadNativeTaskDetail).toHaveBeenCalledTimes(3);
  });
});
